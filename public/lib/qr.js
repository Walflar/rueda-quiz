import qrcode, { stringToBytes } from '../vendor/qrcode.mjs';

qrcode.stringToBytes = stringToBytes;

export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({
    cellSize: 8,
    margin: 2,
    scalable: true,
    alt: 'Código QR para unirse a la partida',
  });
}
