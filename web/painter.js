// The game's renderer. The replay viewer uses this too.

/** One of the game's Vulkan shaders in WebGL's dialect, so that there is only one of each to keep. */
function translate(shader, vertex) {
    const s = shader.replace('#version 450', '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;')
        .replace(/layout\(set[^)]*\) /, '').replace(/layout\(push_constant\) uniform \w+ \{ (.*?) \};/, 'uniform $1')
        .replace(/layout\(location = \d\) (flat )?out/g, '$1out')
    if (!vertex) return s.replace(/layout\(location = \d\) (flat )?in/g, '$1in')
    // Where the room is seen from comes with every corner there, and once a frame here. Up is the other way too.
    return s.replace(/layout\(location = \d\) in vec3 (across|down|deep|origin);/g, 'uniform vec3 $1;')
        .replace('void main()', 'void place()') + '\nvoid main() { place(); gl_Position.y = -gl_Position.y; }\n'
}

const CORNERS = 24576, PARTS = 8

/** Draws what the game makes with WebGL 2. `memory` is always all of the game's, as bytes, and the rest are places in it. */
export function painter(gl, { scene, room, paint }) {
    function link(vertex) {
        const program = gl.createProgram()
        for (const [kind, source] of [[gl.VERTEX_SHADER, translate(vertex, true)], [gl.FRAGMENT_SHADER, translate(paint, false)]]) {
            const s = gl.createShader(kind)
            gl.shaderSource(s, source)
            gl.compileShader(s)
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
            gl.attachShader(program, s)
        }
        gl.linkProgram(program)
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program))
        gl.useProgram(program)
        gl.uniform1iv(gl.getUniformLocation(program, 'images'), [0, 1, 2, 3])
        const at = {}
        for (const name of ['scale', 'across', 'down', 'deep', 'origin']) at[name] = gl.getUniformLocation(program, name)
        return { program, at }
    }
    /** A buffer and what is in it: how many floats each attribute has, and then four bytes of ink. */
    function layout(size, ...floats) {
        const array = gl.createVertexArray(), buffer = gl.createBuffer()
        gl.bindVertexArray(array)
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        let from = 0
        floats.forEach((n, i) => { gl.vertexAttribPointer(i, n, gl.FLOAT, false, size, from); from += n * 4 })
        gl.vertexAttribPointer(floats.length, 4, gl.UNSIGNED_BYTE, true, size, from)
        for (let i = 0; i <= floats.length; i++) gl.enableVertexAttribArray(i)
        return { array, buffer }
    }
    const flat = link(scene), deep = link(room)
    const shapes = layout(20, 2, 2), corners = layout(32, 3, 3, 1)
    const tiles = new Uint16Array(CORNERS / 4 * 6)
    for (let i = 0, n = 0; i < tiles.length; i += 6, n += 4) tiles.set([n, n + 1, n + 2, n, n + 2, n + 3], i)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tiles, gl.STATIC_DRAW)
    const ends = new Uint32Array(PARTS)

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    const textures = [0, 1, 2, 3].map(() => gl.createTexture())
    const made = {
        picture(at, w, h, pixels) {
            gl.activeTexture(gl.TEXTURE0 + at)
            gl.bindTexture(gl.TEXTURE_2D, textures[at])
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
            for (const f of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, f, gl.LINEAR)
            for (const f of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, f, gl.CLAMP_TO_EDGE)
        },
        build(memory, at, n, from) {
            ends.set(new Uint32Array(memory.buffer, from, PARTS))
            gl.bindBuffer(gl.ARRAY_BUFFER, corners.buffer)
            gl.bufferData(gl.ARRAY_BUFFER, memory, gl.STATIC_DRAW, at, n * 32)
        },
        /** `eye` is where twelve numbers are in `memory`, or 0 for no room. */
        draw(memory, at, n, back, eye, shown) {
            const { width, height } = gl.canvas
            gl.viewport(0, 0, width, height)
            gl.clearColor((back >> 16 & 255) / 255, (back >> 8 & 255) / 255, (back & 255) / 255, 1)
            gl.clear(gl.COLOR_BUFFER_BIT)
            if (eye) {
                const rows = floats(memory)
                gl.useProgram(deep.program)
                gl.uniform2f(deep.at.scale, 2 / width, 2 / height)
                gl.uniform3fv(deep.at.across, rows, eye / 4, 3)
                gl.uniform3fv(deep.at.down, rows, eye / 4 + 3, 3)
                gl.uniform3fv(deep.at.deep, rows, eye / 4 + 6, 3)
                gl.uniform3fv(deep.at.origin, rows, eye / 4 + 9, 3)
                gl.bindVertexArray(corners.array)
                for (let i = 0, start = 0; i < PARTS; start = ends[i++]) {
                    if (shown >> i & 1 && ends[i] > start) gl.drawElements(gl.TRIANGLES, (ends[i] - start) / 4 * 6, gl.UNSIGNED_SHORT, start / 4 * 12)
                }
            }
            gl.useProgram(flat.program)
            gl.uniform2f(flat.at.scale, 2 / width, 2 / height)
            gl.bindVertexArray(shapes.array)
            gl.bindBuffer(gl.ARRAY_BUFFER, shapes.buffer)
            gl.bufferData(gl.ARRAY_BUFFER, memory, gl.STREAM_DRAW, at, n * 20)
            if (n) gl.drawArrays(gl.TRIANGLES, 0, n)
        },
    }
    let view = new Float32Array(0)
    const floats = memory => view.buffer === memory.buffer ? view : (view = new Float32Array(memory.buffer))
    for (const i of [1, 2, 3]) made.picture(i, 1, 1, new Uint8Array([255, 255, 255, 255]))
    return made
}
