/** Kéo chép và dán kiểu Excel: phần tính toán, tách khỏi component để test không cần DOM */

/** Các dòng nhận giá trị khi kéo từ `from` tới `to` (lên hoặc xuống), không tính dòng nguồn */
export function fillRange(from: number, to: number): number[] {
  const step = to > from ? 1 : -1;
  return Array.from({ length: Math.abs(to - from) }, (_, i) => from + step * (i + 1));
}

/** Dòng nằm ở tung độ `y`; trên dòng đầu thì lấy dòng đầu, dưới dòng cuối thì lấy dòng cuối. `bottoms`: mép dưới từng dòng */
export function rowAtY(bottoms: readonly number[], y: number): number {
  const i = bottoms.findIndex((b) => y < b);
  return i < 0 ? Math.max(0, bottoms.length - 1) : i;
}

/** Chữ chép từ Excel, Google Sheets: dòng cách bằng xuống dòng, cột cách bằng tab; dòng trống cuối do Excel thêm thì bỏ */
export function parseClipboard(text: string): string[][] {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => line.split('\t').map((cell) => cell.trim()));
}
