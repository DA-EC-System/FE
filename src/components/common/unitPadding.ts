/** Chỗ chừa bên phải ô cho đơn vị: theo số chữ của đơn vị (`ch`) cộng lề, để số không chạy vào dưới đơn vị */
export const unitPadding = (unit: string) => `calc(${[...unit].length}ch + 1.5rem)`;
