// Native WebGL2 CAD Renderer — exact visual parity fallback for WebGPU

function buildPlateVertices() {
  const data = [];
  const pushLine = (x0, y0, z0, x1, y1, z1, r, g, b) => {
    data.push(x0, y0, z0, r, g, b, x1, y1, z1, r, g, b);
  };

  const hx = 150, hy = 160, sx = 162.5;
  for (let x = -hx; x <= hx; x += 10) {
    const major = x % 50 === 0;
    const c = major ? [0.24, 0.29, 0.36] : [0.16, 0.19, 0.24];
    pushLine(x, -hy, 0, x, hy, 0, c[0], c[1], c[2]);
  }
  for (let y = -hy; y <= hy; y += 10) {
    const major = y % 50 === 0;
    const c = major ? [0.24, 0.29, 0.36] : [0.16, 0.19, 0.24];
    pushLine(-hx, y, 0, hx, y, 0, c[0], c[1], c[2]);
  }

  const gc = [0.0, 0.56, 0.36];
  pushLine(-hx, -hy, 0.04, hx, -hy, 0.04, gc[0], gc[1], gc[2]);
  pushLine(hx, -hy, 0.04, hx, hy, 0.04, gc[0], gc[1], gc[2]);
  pushLine(hx, hy, 0.04, -hx, hy, 0.04, gc[0], gc[1], gc[2]);
  pushLine(-hx, hy, 0.04, -hx, -hy, 0.04, gc[0], gc[1], gc[2]);

  const sc = [0.35, 0.38, 0.45];
  for (let y = -hy; y < hy; y += 16) {
    const y1 = Math.min(hy, y + 8);
    pushLine(-sx, y, 0.02, -sx, y1, 0.02, sc[0], sc[1], sc[2]);
    pushLine(sx, y, 0.02, sx, y1, 0.02, sc[0], sc[1], sc[2]);
  }

  pushLine(0, 0, 0.08, 45, 0, 0.08, 0.92, 0.30, 0.28);
  pushLine(0, 0, 0.08, 0, 45, 0.08, 0.28, 0.85, 0.44);
  pushLine(0, 0, 0.08, 0, 0, 45, 0.32, 0.58, 0.98);
  return new Float32Array(data);
}

const SOLID_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNrm;
uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vWorldNrm;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vWorldPos = aPos;
  vWorldNrm = aNrm;
}`;

const SOLID_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNrm;
uniform vec4 uCamSlice;
uniform float uSliceEnabled;
uniform vec4 uBaseColor;
uniform float uHighlight;
out vec4 fragColor;
void main() {
  if (uSliceEnabled > 0.5 && vWorldPos.z > uCamSlice.w) discard;
  vec3 n = normalize(gl_FrontFacing ? vWorldNrm : -vWorldNrm);
  vec3 v = normalize(uCamSlice.xyz - vWorldPos);

  vec3 keyDir  = normalize(vec3(0.55, -0.72, 0.85));
  vec3 fillDir = normalize(vec3(-0.75, 0.45, 0.35));
  vec3 rimDir  = normalize(vec3(-0.20, 0.85, 0.45));

  float diffKey  = max(dot(n, keyDir), 0.0);
  float diffFill = max(dot(n, fillDir), 0.0);
  float diffRim  = max(dot(n, rimDir), 0.0);
  float hemi = 0.32 + 0.14 * (n.z * 0.5 + 0.5);

  vec3 h = normalize(keyDir + v);
  float spec = pow(max(dot(n, h), 0.0), 42.0) * 0.22;
  float fresnel = pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.16;

  vec3 base = uBaseColor.rgb;
  if (!gl_FrontFacing && uSliceEnabled > 0.5) {
    base = mix(base, vec3(0.86, 0.54, 0.24), 0.42);
  }
  if (uHighlight > 0.5) {
    base = mix(base, vec3(0.25, 0.90, 0.62), 0.35);
  }

  vec3 lit = base * (hemi + diffKey * 0.78 + diffFill * 0.32) + vec3(spec + diffRim * 0.12 + fresnel * 0.45);
  fragColor = vec4(lit, uBaseColor.a);
}`;

const EDGE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
out vec3 vWorldPos;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vWorldPos = aPos;
}`;

const EDGE_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
uniform float uSliceZ;
uniform float uSliceEnabled;
uniform float uHighlight;
out vec4 fragColor;
void main() {
  if (uSliceEnabled > 0.5 && vWorldPos.z > uSliceZ) discard;
  vec3 col = uHighlight > 0.5 ? vec3(0.35, 0.96, 0.68) : vec3(0.03, 0.04, 0.05);
  float alpha = uHighlight > 0.5 ? 0.95 : 0.55;
  fragColor = vec4(col, alpha);
}`;

const GRID_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aCol;
uniform mat4 uViewProj;
out vec3 vCol;
void main() {
  gl_Position = uViewProj * vec4(aPos, 1.0);
  vCol = aCol;
}`;

const GRID_FS = `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 fragColor;
void main() {
  fragColor = vec4(vCol, 1.0);
}`;

function compileProgram(gl, vsSrc, fsSrc) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      gl.deleteShader(s);
      throw new Error(`Shader compile error: ${log}`);
    }
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

export function createWebGL2Renderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;

  const solidProg = compileProgram(gl, SOLID_VS, SOLID_FS);
  const edgeProg = compileProgram(gl, EDGE_VS, EDGE_FS);
  const gridProg = compileProgram(gl, GRID_VS, GRID_FS);

  const solidLoc = {
    viewProj: gl.getUniformLocation(solidProg, 'uViewProj'),
    camSlice: gl.getUniformLocation(solidProg, 'uCamSlice'),
    sliceEnabled: gl.getUniformLocation(solidProg, 'uSliceEnabled'),
    baseColor: gl.getUniformLocation(solidProg, 'uBaseColor'),
    highlight: gl.getUniformLocation(solidProg, 'uHighlight'),
  };
  const edgeLoc = {
    viewProj: gl.getUniformLocation(edgeProg, 'uViewProj'),
    sliceZ: gl.getUniformLocation(edgeProg, 'uSliceZ'),
    sliceEnabled: gl.getUniformLocation(edgeProg, 'uSliceEnabled'),
    highlight: gl.getUniformLocation(edgeProg, 'uHighlight'),
  };
  const gridLoc = {
    viewProj: gl.getUniformLocation(gridProg, 'uViewProj'),
  };

  // Grid VAO
  const plateVerts = buildPlateVertices();
  const gridVao = gl.createVertexArray();
  const gridBuf = gl.createBuffer();
  gl.bindVertexArray(gridVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
  gl.bufferData(gl.ARRAY_BUFFER, plateVerts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindVertexArray(null);
  const gridVertexCount = plateVerts.length / 6;

  let width = 1, height = 1;
  let glParts = [];
  let visibleMap = new Map();
  let highlightedId = null;
  let options = { edges: true, xray: false, plate: true, sliceEnabled: false, sliceZ: 1000 };

  function destroyParts() {
    for (const gp of glParts) {
      gl.deleteVertexArray(gp.vao);
      gl.deleteBuffer(gp.posBuf);
      gl.deleteBuffer(gp.nrmBuf);
      if (gp.edgeVao) {
        gl.deleteVertexArray(gp.edgeVao);
        gl.deleteBuffer(gp.edgeBuf);
      }
    }
    glParts = [];
  }

  function setModel(model) {
    destroyParts();
    if (!model) return;
    for (const p of model.parts) {
      if (p.vertexCount === 0) continue;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);

      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.positions, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

      const nrmBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
      gl.bufferData(gl.ARRAY_BUFFER, p.normals, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 12, 0);

      let edgeVao = null, edgeBuf = null;
      if (p.edgeVertexCount > 0) {
        edgeVao = gl.createVertexArray();
        gl.bindVertexArray(edgeVao);
        edgeBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuf);
        gl.bufferData(gl.ARRAY_BUFFER, p.edgePositions, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      }
      gl.bindVertexArray(null);

      glParts.push({
        id: p.id,
        color: p.color,
        vertexCount: p.vertexCount,
        edgeVertexCount: p.edgeVertexCount,
        vao, posBuf, nrmBuf, edgeVao, edgeBuf,
      });
    }
  }

  function render(camera) {
    if (width < 2 || height < 2) return;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.082, 0.094, 0.125, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);

    const { viewProj, eye } = camera.computeMatrices(width / height, false);

    if (options.plate) {
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.useProgram(gridProg);
      gl.uniformMatrix4fv(gridLoc.viewProj, false, viewProj);
      gl.bindVertexArray(gridVao);
      gl.drawArrays(gl.LINES, 0, gridVertexCount);
    }

    gl.useProgram(solidProg);
    gl.uniformMatrix4fv(solidLoc.viewProj, false, viewProj);
    gl.uniform4f(solidLoc.camSlice, eye[0], eye[1], eye[2], options.sliceZ);
    gl.uniform1f(solidLoc.sliceEnabled, options.sliceEnabled ? 1.0 : 0.0);

    if (options.xray) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
    } else {
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.0, 1.5);
    }

    for (const gp of glParts) {
      if (visibleMap.get(gp.id) === false) continue;
      gl.uniform4f(solidLoc.baseColor, gp.color[0], gp.color[1], gp.color[2], options.xray ? 0.30 : 1.0);
      gl.uniform1f(solidLoc.highlight, gp.id === highlightedId ? 1.0 : 0.0);
      gl.bindVertexArray(gp.vao);
      gl.drawArrays(gl.TRIANGLES, 0, gp.vertexCount);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    if (options.edges) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(edgeProg);
      gl.uniformMatrix4fv(edgeLoc.viewProj, false, viewProj);
      gl.uniform1f(edgeLoc.sliceZ, options.sliceZ);
      gl.uniform1f(edgeLoc.sliceEnabled, options.sliceEnabled ? 1.0 : 0.0);
      for (const gp of glParts) {
        if (visibleMap.get(gp.id) === false || !gp.edgeVao) continue;
        gl.uniform1f(edgeLoc.highlight, gp.id === highlightedId ? 1.0 : 0.0);
        gl.bindVertexArray(gp.edgeVao);
        gl.drawArrays(gl.LINES, 0, gp.edgeVertexCount);
      }
      gl.depthFunc(gl.LESS);
    }

    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  return {
    backend: 'WebGL2',
    setModel,
    setPartVisibility(map) { visibleMap = new Map(map); },
    setHighlight(partId) { highlightedId = partId; },
    setOptions(next) { options = { ...options, ...next }; },
    resize(w, h) {
      width = Math.max(1, w);
      height = Math.max(1, h);
      canvas.width = width;
      canvas.height = height;
    },
    render,
    dispose() {
      destroyParts();
      gl.deleteVertexArray(gridVao);
      gl.deleteBuffer(gridBuf);
      gl.deleteProgram(solidProg);
      gl.deleteProgram(edgeProg);
      gl.deleteProgram(gridProg);
    },
  };
}
