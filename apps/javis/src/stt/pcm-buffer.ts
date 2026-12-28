/**
 * PCM chunk helpers.
 *
 * G2 microphone frames and pooled audio buffers may be typed-array views
 * (Uint8Array / Int16Array) whose `byteOffset` is non-zero and whose
 * `byteLength` is smaller than the underlying ArrayBuffer. Sending
 * `chunk.buffer` raw would transmit unrelated bytes before/after the actual
 * PCM data, so every chunk is sliced to its exact [byteOffset, byteOffset +
 * byteLength) range before it goes over the WebSocket.
 */

export type PcmChunk = ArrayBuffer | Uint8Array | Int16Array;

export function toExactPcmArrayBuffer(chunk: PcmChunk): ArrayBuffer {
  if (chunk instanceof ArrayBuffer) {
    return chunk;
  }

  if (ArrayBuffer.isView(chunk)) {
    const view = chunk as ArrayBufferView;
    // slice() returns a new ArrayBuffer holding exactly the viewed bytes.
    return view.buffer.slice(
      view.byteOffset,
      view.byteOffset + view.byteLength
    ) as ArrayBuffer;
  }

  // Defensive fallback for ArrayBuffer-like objects.
  return (chunk as ArrayBuffer).slice(0);
}
