// Z-up CAD linear algebra & interactive orbit camera

export function vec3Sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vec3Add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vec3Scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function vec3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vec3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function vec3Normalize(a) {
  const len = Math.hypot(a[0], a[1], a[2]);
  if (len < 1e-8) return [0, 0, 1];
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function mat4Identity() {
  const out = new Float32Array(16);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

export function mat4Multiply(a, b, out = new Float32Array(16)) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let i = 0; i < 4; i++) {
    const b0 = b[i * 4];
    const b1 = b[i * 4 + 1];
    const b2 = b[i * 4 + 2];
    const b3 = b[i * 4 + 3];
    out[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  }
  return out;
}

export function mat4From3MFTransform(str) {
  if (!str) return mat4Identity();
  const vals = str.trim().split(/\s+/).map(Number);
  if (vals.length !== 12 || vals.some(Number.isNaN)) return mat4Identity();
  // 3MF uses row-vector 4x3: v' = [x y z 1] * M
  const out = new Float32Array(16);
  out[0] = vals[0]; out[1] = vals[1]; out[2] = vals[2]; out[3] = 0;
  out[4] = vals[3]; out[5] = vals[4]; out[6] = vals[5]; out[7] = 0;
  out[8] = vals[6]; out[9] = vals[7]; out[10] = vals[8]; out[11] = 0;
  out[12] = vals[9]; out[13] = vals[10]; out[14] = vals[11]; out[15] = 1;
  return out;
}

export function mat4IsIdentity(m) {
  return (
    m[0] === 1 && m[5] === 1 && m[10] === 1 && m[15] === 1 &&
    m[1] === 0 && m[2] === 0 && m[3] === 0 &&
    m[4] === 0 && m[6] === 0 && m[7] === 0 &&
    m[8] === 0 && m[9] === 0 && m[11] === 0 &&
    m[12] === 0 && m[13] === 0 && m[14] === 0
  );
}

export function mat4LookAt(eye, target, up, out = new Float32Array(16)) {
  const z = vec3Normalize(vec3Sub(eye, target));
  let x = vec3Cross(up, z);
  if (Math.hypot(x[0], x[1], x[2]) < 1e-6) {
    // Fallback when looking straight along +/-Z
    x = [1, 0, 0];
  } else {
    x = vec3Normalize(x);
  }
  const y = vec3Cross(z, x);

  out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0;
  out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0;
  out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
  out[12] = -vec3Dot(x, eye);
  out[13] = -vec3Dot(y, eye);
  out[14] = -vec3Dot(z, eye);
  out[15] = 1;
  return out;
}

export function mat4Perspective(fovy, aspect, near, far, zeroToOne = true, out = new Float32Array(16)) {
  const f = 1.0 / Math.tan(fovy * 0.5);
  out.fill(0);
  out[0] = f / Math.max(aspect, 1e-4);
  out[5] = f;
  out[11] = -1;
  if (zeroToOne) {
    // WebGPU NDC Z in [0, 1]
    out[10] = far / (near - far);
    out[14] = (far * near) / (near - far);
  } else {
    // WebGL2 NDC Z in [-1, 1]
    out[10] = (far + near) / (near - far);
    out[14] = (2 * far * near) / (near - far);
  }
  return out;
}

export function mat4Ortho(left, right, bottom, top, near, far, zeroToOne = true, out = new Float32Array(16)) {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  out.fill(0);
  out[0] = -2 * lr;
  out[5] = -2 * bt;
  out[12] = (left + right) * lr;
  out[13] = (top + bottom) * bt;
  out[15] = 1;
  if (zeroToOne) {
    const nf = 1 / (near - far);
    out[10] = nf;
    out[14] = near * nf;
  } else {
    const nf = 1 / (near - far);
    out[10] = 2 * nf;
    out[14] = (far + near) * nf;
  }
  return out;
}

const VIEW_PRESETS = {
  iso: { azimuth: -Math.PI * 0.32, elevation: 0.40 },
  front: { azimuth: -Math.PI * 0.50, elevation: 0.0 },
  back: { azimuth: Math.PI * 0.50, elevation: 0.0 },
  right: { azimuth: 0.0, elevation: 0.0 },
  left: { azimuth: Math.PI, elevation: 0.0 },
  top: { azimuth: -Math.PI * 0.50, elevation: Math.PI * 0.5 - 0.002 },
  bottom: { azimuth: -Math.PI * 0.50, elevation: -Math.PI * 0.5 + 0.002 },
};

export class OrbitCamera {
  constructor() {
    this.target = [0, 0, 40];
    this.azimuth = VIEW_PRESETS.iso.azimuth;
    this.elevation = VIEW_PRESETS.iso.elevation;
    this.distance = 400;
    this.fov = (38 * Math.PI) / 180;
    this.ortho = false;
    this.aspect = 16 / 9;
    this.boundsRadius = 150;

    // Smooth target state
    this._goalTarget = [...this.target];
    this._goalAzimuth = this.azimuth;
    this._goalElevation = this.elevation;
    this._goalDistance = this.distance;

    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.view = new Float32Array(16);
    this.proj = new Float32Array(16);
    this.viewProj = new Float32Array(16);
  }

  getEye(target = this.target, az = this.azimuth, el = this.elevation, dist = this.distance) {
    const cosEl = Math.cos(el);
    return [
      target[0] + dist * cosEl * Math.cos(az),
      target[1] + dist * cosEl * Math.sin(az),
      target[2] + dist * Math.sin(el),
    ];
  }

  fitBounds(bounds, instant = false) {
    if (!bounds) return;
    const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
    const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
    const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
    const sx = bounds.max[0] - bounds.min[0];
    const sy = bounds.max[1] - bounds.min[1];
    const sz = bounds.max[2] - bounds.min[2];
    const radius = Math.max(10, Math.hypot(sx, sy, sz) * 0.5);

    this.boundsRadius = radius;
    const halfFov = this.fov * 0.5;
    const fitFactor = this.aspect < 1 ? this.aspect : 1;
    const dist = (radius / (Math.sin(halfFov) * fitFactor)) * 1.18;

    this._goalTarget = [cx, cy, cz];
    this._goalDistance = Math.max(20, dist);
    if (instant || this.reducedMotion) {
      this.target = [...this._goalTarget];
      this.distance = this._goalDistance;
    }
  }

  setPreset(name, instant = false) {
    const p = VIEW_PRESETS[name?.toLowerCase()];
    if (!p) return false;
    this._goalAzimuth = p.azimuth;
    this._goalElevation = p.elevation;
    if (instant || this.reducedMotion) {
      this.azimuth = this._goalAzimuth;
      this.elevation = this._goalElevation;
    }
    return true;
  }

  rotate(deltaX, deltaY) {
    const sens = 0.0068;
    this._goalAzimuth -= deltaX * sens;
    this._goalElevation = Math.max(
      -Math.PI * 0.499,
      Math.min(Math.PI * 0.499, this._goalElevation + deltaY * sens),
    );
    if (this.reducedMotion) {
      this.azimuth = this._goalAzimuth;
      this.elevation = this._goalElevation;
    }
  }

  pan(deltaX, deltaY, viewportHeight) {
    const eye = this.getEye(this._goalTarget, this._goalAzimuth, this._goalElevation, this._goalDistance);
    const forward = vec3Normalize(vec3Sub(this._goalTarget, eye));
    let right = vec3Cross(forward, [0, 0, 1]);
    if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
    else right = vec3Normalize(right);
    const up = vec3Normalize(vec3Cross(right, forward));

    const worldPerPx = (2 * this._goalDistance * Math.tan(this.fov * 0.5)) / Math.max(1, viewportHeight);
    const moveRight = vec3Scale(right, -deltaX * worldPerPx);
    const moveUp = vec3Scale(up, deltaY * worldPerPx);
    this._goalTarget = vec3Add(this._goalTarget, vec3Add(moveRight, moveUp));
    if (this.reducedMotion) {
      this.target = [...this._goalTarget];
    }
  }

  zoom(delta) {
    const factor = Math.pow(1.0014, delta);
    this._goalDistance = Math.max(5, Math.min(6000, this._goalDistance * factor));
    if (this.reducedMotion) {
      this.distance = this._goalDistance;
    }
  }

  spin(dt) {
    if (this.reducedMotion) return;
    this._goalAzimuth += dt * 0.42;
  }

  update(dt) {
    if (this.reducedMotion) {
      this.target = [...this._goalTarget];
      this.azimuth = this._goalAzimuth;
      this.elevation = this._goalElevation;
      this.distance = this._goalDistance;
      return false;
    }
    const alpha = 1 - Math.exp(-dt * 14);
    let moving = false;

    const lerp = (a, b) => {
      const d = b - a;
      if (Math.abs(d) > 1e-4) {
        moving = true;
        return a + d * alpha;
      }
      return b;
    };

    this.azimuth = lerp(this.azimuth, this._goalAzimuth);
    this.elevation = lerp(this.elevation, this._goalElevation);
    this.distance = lerp(this.distance, this._goalDistance);
    this.target[0] = lerp(this.target[0], this._goalTarget[0]);
    this.target[1] = lerp(this.target[1], this._goalTarget[1]);
    this.target[2] = lerp(this.target[2], this._goalTarget[2]);
    return moving;
  }

  computeMatrices(aspect, zeroToOne = true) {
    this.aspect = Math.max(aspect, 0.01);
    const eye = this.getEye();
    const up = Math.abs(this.elevation) > Math.PI * 0.48 ? [0, 1, 0] : [0, 0, 1];
    mat4LookAt(eye, this.target, up, this.view);

    const near = Math.max(0.5, this.distance * 0.01);
    const far = Math.max(2000, this.distance + this.boundsRadius * 8 + 1200);

    if (this.ortho) {
      const halfH = this.distance * Math.tan(this.fov * 0.5);
      const halfW = halfH * this.aspect;
      mat4Ortho(-halfW, halfW, -halfH, halfH, -far * 0.5, far, zeroToOne, this.proj);
    } else {
      mat4Perspective(this.fov, this.aspect, near, far, zeroToOne, this.proj);
    }
    mat4Multiply(this.proj, this.view, this.viewProj);
    return { viewProj: this.viewProj, eye };
  }
}
