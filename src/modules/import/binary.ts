/**
 * 二进制与压缩工具
 *
 * 文件导入（Word / PDF）共用的底层能力：
 * - BOM 感知的文本解码
 * - 原生 DecompressionStream 解压（不引入任何第三方库）
 */

/**
 * 把 deflate 原始数据流解压。
 *
 * 用浏览器原生 DecompressionStream；Node 18+ 也内置同名 API，
 * 因此单元测试可以脱离浏览器直接跑。
 *
 * 注意：这里的「raw」指 RFC 1951 **无 zlib 头**的原始 deflate，
 * 是 ZIP（方法 8）使用的格式。PDF 的 /FlateDecode 用的是
 * RFC 1950 **带 zlib 头**的格式，请改用 inflateZlib。
 *
 * @param data 压缩后的字节
 * @returns 解压后的字节
 */
export async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw')
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds)
  const buffer = await new Response(stream).arrayBuffer()
  return new Uint8Array(buffer)
}

/**
 * 解压 zlib 封装（RFC 1950）的 deflate 数据。
 *
 * PDF 的 /FlateDecode 滤镜用的就是这种格式（首字节通常是 0x78）。
 * 少数生成器会写成裸 deflate，因此这里失败后再退回 raw 模式。
 *
 * @param data 压缩后的字节
 * @returns 解压后的字节
 */
export async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  try {
    const ds = new DecompressionStream('deflate')
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds)
    const buffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(buffer)
  } catch {
    return inflateRaw(data)
  }
}

/**
 * 从字节数组解码为文本，自动处理 BOM 与 UTF-16。
 *
 * @param bytes 原始字节
 * @returns 解码后的文本
 */
export function decodeText(bytes: Uint8Array): string {
  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  return new TextDecoder('utf-8').decode(bytes)
}
