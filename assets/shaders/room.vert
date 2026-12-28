#version 450
// The room to clip space. `scale` is 2 / the target size. Each row of the eye times a place in the room gives how far
// across, down and deep it is, and across and down are divided by deep.
layout(push_constant) uniform Push { vec2 scale; };
layout(location = 0) in vec3 one;
// A place in an image, or a line's other end.
layout(location = 1) in vec3 two;
// 0 for a surface. For a line, 1 and -1 are the two corners at the first end, and 2 and -2 those at the second.
layout(location = 2) in float side;
layout(location = 3) in vec4 ink_in;
layout(location = 4) in vec3 across;
layout(location = 5) in vec3 down;
layout(location = 6) in vec3 deep;
layout(location = 7) in vec3 origin;
layout(location = 0) out vec2 at;
layout(location = 1) flat out vec4 ink;

vec3 see(vec3 p) { p -= origin; return vec3(dot(across, p), dot(down, p), dot(deep, p)); }

void main() {
    vec3 a = see(one);
    at = two.xy;
    ink = ink_in;
    // The walls are at least 3 away, and `near` is how deep that is in a corner of the view. This drops what is behind the
    // player. Cutting any closer puts the ends so far outside the picture that a tile's two triangles round them differently,
    // which leaves a gap between the two.
    float near = 2.9 / sqrt(1.0 + 1.0 / dot(across, across) + 1.0 / dot(down, down));
    gl_Position = vec4(a.xy, a.z - near, a.z);
    if (side == 0.0) return;

    // Lines are 1 pixel wide however far away. Cut them to the view first, because what is behind has no place in it.
    vec3 b = see(two);
    vec4 from = a.z + vec4(a.x, -a.x, a.y, -a.y), to = b.z + vec4(b.x, -b.x, b.y, -b.y);
    float first = 0.0, last = 1.0;
    for (int i = 0; i < 4; i++) {
        if (from[i] < 0.0 && to[i] < 0.0) last = -1.0;
        else if (from[i] < 0.0) first = max(first, from[i] / (from[i] - to[i]));
        else if (to[i] < 0.0) last = min(last, from[i] / (from[i] - to[i]));
    }
    gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
    if (first >= last) return;
    vec3 p = mix(a, b, first), q = mix(a, b, last);
    vec2 start = p.xy / p.z, end = q.xy / q.z, along = (end - start) / scale;
    if (length(along) < 0.01) return;
    vec2 out_by = vec2(-along.y, along.x) / length(along) * 0.5 * sign(side);
    gl_Position.xy = (abs(side) > 1.5 ? end : start) + out_by * scale;
}
