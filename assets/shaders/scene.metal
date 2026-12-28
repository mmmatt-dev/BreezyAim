// The same picture as scene.vert, room.vert and scene.frag. The numbers match src/canvas.blood.
#include <metal_stdlib>
using namespace metal;

struct Vertex { packed_float2 pos, at; uint ink; };
struct Corner { float4 pos [[position]]; float2 at; float4 ink [[flat]]; };
// A corner of the room, and where the room is seen from. Both are explained in room.vert.
struct Post { packed_float3 one, two; float side; uint ink; };
struct Eye { packed_float3 across, down, deep, origin; };

// Pixels to clip space. `scale` is 2 / the target size.
vertex Corner place(uint i [[vertex_id]], const device Vertex *v [[buffer(0)]], constant float2 &scale [[buffer(1)]]) {
    float2 p = float2(v[i].pos) * scale - 1.0;
    return { float4(p.x, -p.y, 0.0, 1.0), v[i].at, unpack_unorm4x8_to_float(v[i].ink) };
}

float3 see(constant Eye &eye, float3 p) { p -= float3(eye.origin); return float3(dot(float3(eye.across), p), dot(float3(eye.down), p), dot(float3(eye.deep), p)); }

// The room to clip space.
vertex Corner stand(uint i [[vertex_id]], const device Post *v [[buffer(0)]], constant float2 &scale [[buffer(1)]], constant Eye &eye [[buffer(2)]]) {
    float side = v[i].side;
    float3 a = see(eye, float3(v[i].one));
    // The walls are at least 3 away, and `near` is how deep that is in a corner of the view. This drops what is behind the
    // player. Cutting any closer puts the ends so far outside the picture that a tile's two triangles round them differently,
    // which leaves a gap between the two.
    float3 across = float3(eye.across), down = float3(eye.down);
    float near = 2.9 / sqrt(1.0 + 1.0 / dot(across, across) + 1.0 / dot(down, down));
    Corner c = { float4(a.x, -a.y, a.z - near, a.z), float3(v[i].two).xy, unpack_unorm4x8_to_float(v[i].ink) };
    if (side == 0.0) return c;

    // Lines are 1 pixel wide however far away. Cut them to the view first, because what is behind has no place in it.
    float3 b = see(eye, float3(v[i].two));
    float4 from = a.z + float4(a.x, -a.x, a.y, -a.y), to = b.z + float4(b.x, -b.x, b.y, -b.y);
    float first = 0.0, last = 1.0;
    for (int k = 0; k < 4; k++) {
        if (from[k] < 0.0 && to[k] < 0.0) last = -1.0;
        else if (from[k] < 0.0) first = max(first, from[k] / (from[k] - to[k]));
        else if (to[k] < 0.0) last = min(last, from[k] / (from[k] - to[k]));
    }
    c.pos = float4(0.0, 0.0, 0.0, 1.0);
    if (first >= last) return c;
    float3 p = mix(a, b, first), q = mix(a, b, last);
    float2 start = p.xy / p.z, end = q.xy / q.z, along = (end - start) / scale;
    if (length(along) < 0.01) return c;
    float2 out_by = float2(-along.y, along.x) / length(along) * 0.5 * sign(side);
    float2 place = (abs(side) > 1.5 ? end : start) + out_by * scale;
    c.pos.xy = float2(place.x, -place.y);
    return c;
}

// The ink's alpha byte says what to draw.
fragment float4 paint(Corner c [[stage_in]], array<texture2d<float>, 4> images [[texture(0)]]) {
    constexpr sampler smooth(filter::linear, address::clamp_to_edge);
    int kind = int(c.ink.a * 255.0 + 0.5);
    float pixel = fwidth(c.at.x);
    if (kind == 0) return float4(c.ink.rgb, 1.0);
    if (kind == 2) return images[0].sample(smooth, c.at, level(0.0));
    if (kind == 3) return images[1].sample(smooth, c.at, level(0.0));
    if (kind == 4) return images[2].sample(smooth, c.at, level(0.0));
    if (kind == 5) return images[3].sample(smooth, c.at, level(0.0));
    // Play triangle, measured from the middle of its left edge.
    if (kind == 7) {
        float slope = (5.5 - 0.55 * c.at.x - abs(c.at.y)) / sqrt(1.0 + 0.55 * 0.55);
        float alpha = clamp(min(c.at.x, slope) / pixel + 0.5, 0.0, 1.0);
        return float4(c.ink.rgb, alpha);
    }
    // Letters and the splat are stored as the distance to their edge, up to 5 texels. An outline reaches 3 further.
    float letter = 1.0;
    if (kind == 1 || kind == 6 || kind >= 192) {
        float edge = (images[0].sample(smooth, c.at / float2(images[0].get_width(), images[0].get_height()), level(0.0)).a - 0.5) * 10.0;
        letter = clamp((kind == 6 ? edge + 3.0 : edge) / pixel + 0.5, 0.0, 1.0);
    }
    if (kind == 1 || kind == 6) return float4(c.ink.rgb, letter);
    // Faded text and rectangles. The low six bits are the opacity.
    if (kind >= 128) {
        float alpha = float(kind & 63) / 63.0;
        return float4(c.ink.rgb, alpha * letter);
    }
    // A ring this many pixels thick. `at` is in outer radii.
    if (kind >= 32) {
        float d = length(c.at) / pixel, outer = 1.0 / pixel;
        return float4(c.ink.rgb, clamp(outer - d + 0.5, 0.0, 1.0) * clamp(d - outer + float(kind - 32) + 0.5, 0.0, 1.0));
    }

    // A target. `at` is in radii from its centre; pills are stretched by a straight middle.
    int shape = (kind - 8) & 3, finish = (kind - 8) >> 2;
    float2 p = c.at;
    if (shape == 1) p.y -= clamp(p.y, -1.0, 1.0);
    if (shape == 2) p.x -= clamp(p.x, -1.0, 1.0);
    float r = shape == 3 ? max(abs(p.x), abs(p.y)) : length(p);
    // Ghosts use the same three finishes as the live target.
    float opacity = finish >= 3 ? 0.63 : 1.0;
    if (finish >= 3) finish -= 3;
    float shade = 1.0;
    if (finish == 0) {
        float z = sqrt(max(0.0, 1.0 - r * r));
        shade = 0.59 + 0.41 * max(0.0, 0.84 * z - 0.32 * p.x - 0.44 * p.y);
    }
    if (finish == 2) {
        float4 rings = clamp((r - float4(0.3317, 0.6, 0.7483, 0.922)) / pixel + 0.5, 0.0, 1.0);
        shade = mix(1.0, 0.54, rings.x - rings.y + rings.z - rings.w);
    }
    return float4(c.ink.rgb * shade, opacity * clamp((1.0 - r) / pixel + 0.5, 0.0, 1.0));
}
