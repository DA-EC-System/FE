/**
 * Gom lượt lưu của nhiều dòng thành một lần gọi API (kéo chép, dán). Mỗi dòng vẫn xếp hàng riêng trong `RowSaveQueue` để
 * lấy đúng version; dòng nào tới lượt thì nộp phần của mình, đủ mọi dòng mới gọi `send` một lần.
 */
export class RowBatch<I, R> {
  private items: I[] = [];
  private resolve!: (results: R[]) => void;
  private reject!: (reason: unknown) => void;
  private done = new Promise<R[]>((resolve, reject) => {
    this.resolve = resolve;
    this.reject = reject;
  });

  constructor(
    private size: number,
    private send: (items: I[]) => Promise<R[]>,
  ) {}

  async add(item: I): Promise<R> {
    const at = this.items.push(item) - 1;
    if (this.items.length === this.size) this.send(this.items).then(this.resolve, this.reject);
    const result = (await this.done)[at];
    if (result === undefined) throw new Error('Thiếu kết quả lưu của một dòng');
    return result;
  }
}
