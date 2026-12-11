import { isDesktop } from './desktop';
import type { UpscaleSharpness } from './playback-settings';

const vertex = `
attribute vec2 position;
varying vec2 uv;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
  uv = position * vec2(0.5, -0.5) + 0.5;
}
`;

const fragment = `
precision highp float;
uniform sampler2D frame;
uniform vec2 size;
uniform float sharpness;
uniform bool enlarge;
varying vec2 uv;

vec3 bicubic(vec2 p) {
  vec2 base = floor(p - 0.5) + 0.5;
  vec2 x = p - base;
  vec2 w0 = x * (-0.5 + x * (1.0 - 0.5 * x));
  vec2 w1 = 1.0 + x * x * (-2.5 + 1.5 * x);
  vec2 w2 = x * (0.5 + x * (2.0 - 1.5 * x));
  vec2 w3 = x * x * (-0.5 + 0.5 * x);
  vec2 middle = w1 + w2;
  vec2 a = (base - 1.0) / size;
  vec2 b = (base + w2 / middle) / size;
  vec2 c = (base + 2.0) / size;

  // Combine the two central Catmull–Rom taps with hardware linear sampling.
  return w0.y * (
    w0.x * texture2D(frame, a).rgb +
    middle.x * texture2D(frame, vec2(b.x, a.y)).rgb +
    w3.x * texture2D(frame, vec2(c.x, a.y)).rgb
  ) + middle.y * (
    w0.x * texture2D(frame, vec2(a.x, b.y)).rgb +
    middle.x * texture2D(frame, b).rgb +
    w3.x * texture2D(frame, vec2(c.x, b.y)).rgb
  ) + w3.y * (
    w0.x * texture2D(frame, vec2(a.x, c.y)).rgb +
    middle.x * texture2D(frame, vec2(b.x, c.y)).rgb +
    w3.x * texture2D(frame, c).rgb
  );
}

void main() {
  vec3 color = enlarge ? bicubic(uv * size) : texture2D(frame, uv).rgb;
  if (sharpness > 0.0) {
    vec2 step = 1.0 / size;
    vec3 blur = 0.25 * (
      texture2D(frame, uv + vec2(step.x, 0.0)).rgb +
      texture2D(frame, uv - vec2(step.x, 0.0)).rgb +
      texture2D(frame, uv + vec2(0.0, step.y)).rgb +
      texture2D(frame, uv - vec2(0.0, step.y)).rgb
    );
    color += sharpness * clamp(color - blur, -0.12, 0.12);
  }
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

export const supportsBicubicUpscaling = () =>
  isDesktop() &&
  document.documentElement.dataset.mobile === 'ios' &&
  typeof WebGLRenderingContext !== 'undefined';

export function upscaleVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  enlarge: boolean,
  sharpness: UpscaleSharpness
) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return;

  const program = gl.createProgram()!;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const position = gl.getAttribLocation(program, 'position');
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1f(
    gl.getUniformLocation(program, 'sharpness'),
    sharpness === 'strong' ? 0.6 : sharpness === 'moderate' ? 0.3 : 0
  );
  const inputSize = gl.getUniformLocation(program, 'size');
  const upscaling = gl.getUniformLocation(program, 'enlarge');

  let blocked = false;
  let uploaded = false;
  let frame: number | undefined;
  const hide = () => {
    canvas.hidden = true;
  };
  const draw = () => {
    const { videoWidth, videoHeight, clientWidth, clientHeight } = video;
    const fit = Math.min(clientWidth / videoWidth, clientHeight / videoHeight);
    const pixelRatio = Math.min(fit * devicePixelRatio, 1920 / videoWidth, 1920 / videoHeight);
    const scale = enlarge && pixelRatio > 1;
    if (
      blocked ||
      document.hidden ||
      video.readyState < 2 ||
      !videoWidth ||
      !videoHeight ||
      !(pixelRatio > 0) ||
      (!scale && sharpness === 'off') ||
      Array.from(video.textTracks).some(track => track.mode === 'showing')
    ) {
      hide();
      return;
    }

    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      if (!uploaded && gl.getError() !== gl.NO_ERROR) throw new Error('Video texture unavailable');
      uploaded = true;
    } catch {
      // Some direct MP4 and HLS providers allow playback but deny frame access.
      blocked = true;
      hide();
      return;
    }
    const width = Math.max(1, Math.round(videoWidth * pixelRatio));
    const height = Math.max(1, Math.round(videoHeight * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.style.width = `${videoWidth * fit}px`;
    canvas.style.height = `${videoHeight * fit}px`;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(inputSize, videoWidth, videoHeight);
    gl.uniform1i(upscaling, Number(scale));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.hidden = false;
  };
  const request = video.requestVideoFrameCallback?.bind(video) ?? requestAnimationFrame;
  const cancel = video.cancelVideoFrameCallback?.bind(video) ?? cancelAnimationFrame;
  const next = () => {
    frame = undefined;
    draw();
    schedule();
  };
  const schedule = () => {
    if (frame === undefined && !blocked && !video.paused) frame = request(next);
  };
  const lost = () => {
    blocked = true;
    hide();
    if (frame !== undefined) cancel(frame);
  };
  const resize = new ResizeObserver(draw);
  resize.observe(video);
  const events = ['loadeddata', 'seeked', 'resize'];
  for (const event of events) video.addEventListener(event, draw);
  video.addEventListener('emptied', hide);
  video.addEventListener('playing', schedule);
  video.textTracks.addEventListener('change', draw);
  canvas.addEventListener('webglcontextlost', lost);
  document.addEventListener('visibilitychange', draw);
  draw();
  schedule();

  return () => {
    if (frame !== undefined) cancel(frame);
    resize.disconnect();
    for (const event of events) video.removeEventListener(event, draw);
    video.removeEventListener('emptied', hide);
    video.removeEventListener('playing', schedule);
    video.textTracks.removeEventListener('change', draw);
    canvas.removeEventListener('webglcontextlost', lost);
    document.removeEventListener('visibilitychange', draw);
    hide();
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  };
}
