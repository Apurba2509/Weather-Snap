/** Starts compiling straight away; finish() is called once the driver is done. */
export function startProgram(gl, name, vertex, fragment) {
  const p = gl.createProgram()
  const shaders = [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].map(([type, src]) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(p, s)
    return s
  })
  gl.linkProgram(p)
  const finish = () => {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = shaders.map((s) => gl.getShaderInfoLog(s)).filter(Boolean).join('\n')
      throw new Error(`Shader "${name}" failed: ${gl.getProgramInfoLog(p)}\n${logs}`)
    }
    shaders.forEach((s) => gl.deleteShader(s))
    const uniforms = []
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < count; i++) {
      const { name: full, type, size } = gl.getActiveUniform(p, i)
      uniforms.push({ name: full.replace('[0]', ''), type, size, at: gl.getUniformLocation(p, full) })
    }
    return { p, uniforms, name }
  }
  return { p, finish }
}

/** Compiles everything at once where the browser allows it, without freezing the page. */
export async function buildPrograms(gl, sources) {
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  const jobs = Object.entries(sources).map(([name, [v, f]]) => [name, startProgram(gl, name, v, f)])
  if (parallel) {
    while (jobs.some(([, j]) => !gl.getProgramParameter(j.p, parallel.COMPLETION_STATUS_KHR))) {
      if (gl.isContextLost()) throw new Error('Graphics context lost')
      await new Promise((r) => setTimeout(r, 12))
    }
  }
  return Object.fromEntries(jobs.map(([name, j]) => [name, j.finish()]))
}

/** Sets every uniform a program has from one bag of values and textures. */
export function bind(gl, program, values, textures) {
  gl.useProgram(program.p)
  let slot = 0
  for (const { name, type, size, at } of program.uniforms) {
    const t = textures[name]
    if (t !== undefined) {
      gl.activeTexture(gl.TEXTURE0 + slot)
      gl.bindTexture(type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D, t)
      gl.uniform1i(at, slot++)
      continue
    }
    const v = values[name]
    if (v === undefined) continue
    if (type === gl.FLOAT) size > 1 ? gl.uniform1fv(at, v) : gl.uniform1f(at, v)
    else if (type === gl.FLOAT_VEC2) gl.uniform2fv(at, v)
    else if (type === gl.FLOAT_VEC3) gl.uniform3fv(at, v)
    else if (type === gl.FLOAT_VEC4) gl.uniform4fv(at, v)
    else if (type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(at, false, v)
    else if (type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(at, false, v)
  }
  gl.activeTexture(gl.TEXTURE0)
}

export function set(gl, program, name, ...v) {
  const u = program.uniforms.find((x) => x.name === name)
  if (!u) return
  if (v[0].length) {
    if (u.type === gl.FLOAT_MAT4) gl.uniformMatrix4fv(u.at, false, v[0])
    else gl[`uniform${v[0].length}fv`](u.at, v[0])
  } else gl.uniform1f(u.at, v[0])
}

export function texture(gl, w, h, format, { filter = gl.LINEAR, min = filter, wrap = gl.CLAMP_TO_EDGE, levels = 1 } = {}) {
  const t = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  return t
}

/** Something to draw into: optional depth, mip levels, or several samples per pixel. */
export function target(gl, w, h, format, { depth = false, samples = 0, levels = 1, min } = {}) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h))
  const fb = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  const out = { fb, w, h, levels }
  const buffer = (attach, kind) => {
    const b = gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER, b)
    if (samples) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, kind, w, h)
    else gl.renderbufferStorage(gl.RENDERBUFFER, kind, w, h)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attach, gl.RENDERBUFFER, b)
    return b
  }
  if (samples) out.color = buffer(gl.COLOR_ATTACHMENT0, format)
  else {
    out.t = texture(gl, w, h, format, { levels, min })
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, out.t, 0)
  }
  if (depth) out.depth = buffer(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24)
  out.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  return out
}

export function drop(gl, t) {
  if (!t) return
  if (t.t) gl.deleteTexture(t.t)
  if (t.color) gl.deleteRenderbuffer(t.color)
  if (t.depth) gl.deleteRenderbuffer(t.depth)
  gl.deleteFramebuffer(t.fb)
}

/** layout: [location, size, type, normalised, offset, perInstance] */
export function mesh(gl, vertices, indices, stride, layout) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const vbo = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
  for (const [at, size, type, norm, offset, each] of layout) {
    gl.enableVertexAttribArray(at)
    gl.vertexAttribPointer(at, size, type, norm, stride, offset)
    if (each) gl.vertexAttribDivisor(at, 1)
  }
  let ibo = null
  if (indices) {
    ibo = gl.createBuffer()
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  }
  gl.bindVertexArray(null)
  return { vao, vbo, ibo }
}
export function dropMesh(gl, m) {
  if (!m) return
  gl.deleteVertexArray(m.vao)
  gl.deleteBuffer(m.vbo)
  if (m.ibo) gl.deleteBuffer(m.ibo)
}
