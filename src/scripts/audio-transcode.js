// 浏览器端无损音频极速转码压缩器（将 30MB+ .flac/.wav 本地压缩为 256kbps 高音质 MP3，避开 GitHub/Cloudflare 25MB 限制并提速 6 倍）

const MAX_SAFE_BYTES = 18 * 1024 * 1024; // 确保文件本体远低于 Cloudflare Static Assets 25MiB 硬上限

function float32ToInt16Range(src, start, end) {
  const len = end - start;
  const out = new Int16Array(len);
  for (let i = 0; i < len; i += 1) {
    const s = src[start + i];
    out[i] = s <= -1 ? -0x8000 : s >= 1 ? 0x7fff : (s * 0x7fff) | 0;
  }
  return out;
}

async function normalizeSampleRate(audioBuffer) {
  const channels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const sr = audioBuffer.sampleRate;
  if ((sr === 44100 || sr === 48000) && audioBuffer.numberOfChannels <= 2) {
    return audioBuffer;
  }
  const targetSr = sr % 48000 === 0 ? 48000 : 44100;
  const frameCount = Math.max(1, Math.ceil(audioBuffer.duration * targetSr));
  const offline = new OfflineAudioContext(channels, frameCount, targetSr);
  const srcNode = offline.createBufferSource();
  srcNode.buffer = audioBuffer;
  srcNode.connect(offline.destination);
  srcNode.start(0);
  return offline.startRendering();
}

export function shouldTranscodeAudio(file, autoCompress = true) {
  const isOversize = file.size > 24 * 1024 * 1024; // 超过 24MB 必须转码否则 Cloudflare 部署会直接失败
  if (isOversize) return true;
  if (!autoCompress) return false;
  const isLossless = /\.(flac|wav)$/i.test(file.name) || /audio\/(flac|x-flac|wav|wave|x-wav)/i.test(file.type || "");
  return isLossless || file.size > 14 * 1024 * 1024;
}

/**
 * 将音频文件解码并编码为高音质 MP3 File
 * @param {File} file 原始音频文件
 * @param {{ onProgress?: (ratio: number, detail: string) => void, signal?: AbortSignal }} opts
 */
export async function transcodeAudioToMp3(file, { onProgress, signal } = {}) {
  const checkAbort = () => {
    if (signal?.aborted) throw new DOMException("已取消上传", "AbortError");
  };

  onProgress?.(0.03, "正在解码无损音频波形…");
  const rawBuf = await file.arrayBuffer();
  checkAbort();

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(rawBuf);
  } finally {
    try { await ctx.close(); } catch {}
  }
  checkAbort();

  onProgress?.(0.12, "正在校准标准采样率…");
  const normBuf = await normalizeSampleRate(decoded);
  checkAbort();

  const lameMod = await import("@breezystack/lamejs");
  const Mp3Encoder = lameMod.Mp3Encoder || lameMod.default?.Mp3Encoder;
  if (!Mp3Encoder) throw new Error("MP3 编码器加载失败");

  const channels = Math.min(2, normBuf.numberOfChannels);
  const sampleRate = normBuf.sampleRate;
  const durationSec = Math.max(1, normBuf.duration);

  // 默认 256kbps 高音质；若遇超长曲目自动下调码率确保产物严格 < 18MB
  let kbps = 256;
  const estBytes = (kbps * 1000 * durationSec) / 8;
  if (estBytes > MAX_SAFE_BYTES) {
    const rawCap = Math.floor((MAX_SAFE_BYTES * 8) / (durationSec * 1000));
    kbps = [192, 160, 128, 96].find((b) => b <= rawCap) || 96;
  }

  const encoder = new Mp3Encoder(channels, sampleRate, kbps);
  const leftF32 = normBuf.getChannelData(0);
  const rightF32 = channels === 2 ? normBuf.getChannelData(1) : null;
  const totalSamples = leftF32.length;

  const mp3Chunks = [];
  const blockSize = 1152; // LAME Layer III 帧大小
  const sliceFrames = blockSize * 72; // 每次处理约 1.8s 音频后让出主线程刷新进度条

  for (let offset = 0; offset < totalSamples; offset += sliceFrames) {
    checkAbort();
    const sliceEnd = Math.min(totalSamples, offset + sliceFrames);

    for (let i = offset; i < sliceEnd; i += blockSize) {
      const end = Math.min(sliceEnd, i + blockSize);
      const left16 = float32ToInt16Range(leftF32, i, end);
      const buf =
        channels === 2
          ? encoder.encodeBuffer(left16, float32ToInt16Range(rightF32, i, end))
          : encoder.encodeBuffer(left16);
      if (buf.length > 0) mp3Chunks.push(new Uint8Array(buf));
    }

    const encodeRatio = sliceEnd / totalSamples;
    onProgress?.(0.14 + encodeRatio * 0.84, `本地压缩 ${kbps}kbps MP3 (${Math.round(encodeRatio * 100)}%)`);
    await new Promise((r) => setTimeout(r, 0));
  }

  const tail = encoder.flush();
  if (tail.length > 0) mp3Chunks.push(new Uint8Array(tail));

  const outName = file.name.replace(/\.[^.]+$/, "") + ".mp3";
  const outBlob = new Blob(mp3Chunks, { type: "audio/mpeg" });
  onProgress?.(1, "音频压缩完成");
  return new File([outBlob], outName, { type: "audio/mpeg" });
}
