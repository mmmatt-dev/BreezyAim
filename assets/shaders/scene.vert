#version 450
// Pixels to clip space. `scale` is 2 / the target size.
layout(push_constant) uniform Push { vec2 scale; };
layout(location = 0) in vec2 pos;
layout(location = 1) in vec2 at_in;
layout(location = 2) in vec4 ink_in;
layout(location = 0) out vec2 at;
layout(location = 1) flat out vec4 ink;
void main() {
    gl_Position = vec4(pos * scale - 1.0, 0.0, 1.0);
    at = at_in;
    ink = ink_in;
}
