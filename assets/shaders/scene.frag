#version 450
// The ink's alpha byte says what to draw. The numbers match `src/canvas.blood`.
layout(set = 0, binding = 0) uniform sampler2D images[4];
layout(location = 0) in vec2 at;
layout(location = 1) flat in vec4 ink;
layout(location = 0) out vec4 colour;

void main() {
    int kind = int(ink.a * 255.0 + 0.5);
    float pixel = fwidth(at.x);
    colour = vec4(ink.rgb, 1.0);
    if (kind == 0) return;
    if (kind == 2) { colour = textureLod(images[0], at, 0.0); return; }
    if (kind == 3) { colour = textureLod(images[1], at, 0.0); return; }
    if (kind == 4) { colour = textureLod(images[2], at, 0.0); return; }
    if (kind == 5) { colour = textureLod(images[3], at, 0.0); return; }
    // Play triangle, measured from the middle of its left edge.
    if (kind == 7) {
        float slope = (5.5 - 0.55 * at.x - abs(at.y)) / sqrt(1.0 + 0.55 * 0.55);
        float alpha = clamp(min(at.x, slope) / pixel + 0.5, 0.0, 1.0);
        colour.a = alpha; return;
    }
    // Letters and the splat are stored as the distance to their edge, up to 5 texels. An outline reaches 3 further.
    float letter = 1.0;
    if (kind == 1 || kind == 6 || kind >= 192) {
        float edge = (textureLod(images[0], at / vec2(textureSize(images[0], 0)), 0.0).a - 0.5) * 10.0;
        letter = clamp((kind == 6 ? edge + 3.0 : edge) / pixel + 0.5, 0.0, 1.0);
    }
    if (kind == 1 || kind == 6) { colour.a = letter; return; }
    // Faded text and rectangles. The low six bits are the opacity.
    if (kind >= 128) {
        colour.a = float(kind & 63) / 63.0 * letter;
        return;
    }
    // A ring this many pixels thick. `at` is in outer radii.
    if (kind >= 32) {
        float d = length(at) / pixel, outer = 1.0 / pixel;
        colour.a = clamp(outer - d + 0.5, 0.0, 1.0) * clamp(d - outer + float(kind - 32) + 0.5, 0.0, 1.0);
        return;
    }

    // A target. `at` is in radii from its centre; pills are stretched by a straight middle.
    int shape = (kind - 8) & 3, finish = (kind - 8) >> 2;
    vec2 p = at;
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
        vec4 rings = clamp((r - vec4(0.3317, 0.6, 0.7483, 0.922)) / pixel + 0.5, 0.0, 1.0);
        shade = mix(1.0, 0.54, rings.x - rings.y + rings.z - rings.w);
    }
    colour = vec4(ink.rgb * shade, opacity * clamp((1.0 - r) / pixel + 0.5, 0.0, 1.0));
}
