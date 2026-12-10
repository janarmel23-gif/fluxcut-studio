// @ts-check
// WebGPU adapter + device. Started once at app start (async); the renderer uses it only when status is 'ready'.
// A lost device is rebuilt after 2 s; any validation error marks the GPU path broken so frames fall back to Canvas.

/** @type {{ status: 'idle'|'starting'|'ready'|'unsupported'|'lost'|'broken', device: any, adapter: any, info: any, error: string|null, f16: boolean }} */
const S = { status: 'idle', device: null, adapter: null, info: null, error: null, f16: false };
const lostHandlers = new Set();
export const gpuState = () => S;
export const onDeviceLost = (fn) => { lostHandlers.add(fn); return () => lostHandlers.delete(fn); };
/** Called when a frame threw or the device reported an error: stop using the GPU until the next start. */
export function markBroken(err) {
  if (S.status === 'broken') return;
  S.status = 'broken'; S.error = String(err?.message || err || 'error');
  console.warn('WebGPU renderer disabled, using the compatible renderer:', S.error);
}

export async function initDevice() {
  if (S.status === 'ready' || S.status === 'starting') return S;
  const gpu = /** @type {any} */ (globalThis.navigator)?.gpu;
  if (!gpu) { S.status = 'unsupported'; return S; }
  S.status = 'starting';
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) { S.status = 'unsupported'; return S; }
    S.f16 = adapter.features.has('shader-f16');
    const device = await adapter.requestDevice();
    device.lost.then((/** @type {any} */ info) => {
      if (S.device !== device) return;
      console.warn('WebGPU device lost:', info.message);
      S.status = 'lost'; S.device = null; lostHandlers.forEach((f) => f());
      if (info.reason !== 'destroyed') setTimeout(initDevice, 2000);
    });
    device.addEventListener('uncapturederror', (/** @type {any} */ e) => markBroken(e.error));
    S.adapter = adapter; S.device = device; S.info = adapter.info || {}; S.status = 'ready'; S.error = null;
  } catch (e) { S.status = 'unsupported'; S.error = String(e?.message || e); }
  return S;
}
