/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 * Kept dependency-free so the analysis worker stays small and portable.
 */
export class FFT {
  readonly size: number
  private readonly levels: number
  private readonly cosTable: Float64Array
  private readonly sinTable: Float64Array
  private readonly reverse: Uint32Array

  constructor(size: number) {
    if (size < 2 || (size & (size - 1)) !== 0) {
      throw new Error('FFT size must be a power of two')
    }

    this.size = size
    this.levels = Math.round(Math.log2(size))
    const half = size >> 1

    this.cosTable = new Float64Array(half)
    this.sinTable = new Float64Array(half)
    for (let i = 0; i < half; i += 1) {
      const angle = (2 * Math.PI * i) / size
      this.cosTable[i] = Math.cos(angle)
      this.sinTable[i] = Math.sin(angle)
    }

    this.reverse = new Uint32Array(size)
    for (let i = 0; i < size; i += 1) {
      let value = i
      let reversed = 0
      for (let bit = 0; bit < this.levels; bit += 1) {
        reversed = (reversed << 1) | (value & 1)
        value >>>= 1
      }
      this.reverse[i] = reversed
    }
  }

  transform(re: Float64Array, im: Float64Array): void {
    const size = this.size

    for (let i = 0; i < size; i += 1) {
      const j = this.reverse[i]
      if (j > i) {
        const reTmp = re[i]
        const imTmp = im[i]
        re[i] = re[j]
        im[i] = im[j]
        re[j] = reTmp
        im[j] = imTmp
      }
    }

    for (let span = 2; span <= size; span <<= 1) {
      const half = span >> 1
      const step = size / span

      for (let start = 0; start < size; start += span) {
        for (let offset = 0, twiddle = 0; offset < half; offset += 1, twiddle += step) {
          const even = start + offset
          const odd = even + half
          const cos = this.cosTable[twiddle]
          const sin = this.sinTable[twiddle]

          const oddRe = re[odd] * cos + im[odd] * sin
          const oddIm = -re[odd] * sin + im[odd] * cos

          re[odd] = re[even] - oddRe
          im[odd] = im[even] - oddIm
          re[even] += oddRe
          im[even] += oddIm
        }
      }
    }
  }
}
