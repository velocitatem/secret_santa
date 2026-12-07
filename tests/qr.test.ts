import { describe, expect, it } from 'bun:test';
import { encodeQrMatrix, renderQrSvg } from '../shared/qr.ts';

function assertFinderAt(matrix: boolean[][], topR: number, leftC: number): void {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      const onOuter = r === 0 || r === 6 || c === 0 || c === 6;
      const onInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      const expected = onOuter || onInner;
      expect(matrix[topR + r][leftC + c]).toBe(expected);
    }
  }
}

describe('QR SVG encoder', () => {
  it('encodes 32-hex private slip URLs into a valid V4 (33x33) matrix with intact finders and dark module', () => {
    const url = 'http://localhost:3000/pass/0123456789abcdef0123456789abcdef';
    const matrix = encodeQrMatrix(url);

    expect(matrix.length).toBe(33);
    for (const row of matrix) {
      expect(row.length).toBe(33);
    }

    assertFinderAt(matrix, 0, 0);
    assertFinderAt(matrix, 0, 26);
    assertFinderAt(matrix, 26, 0);

    // Dark module at (4*version + 9, 8) -> (25, 8)
    expect(matrix[25][8]).toBe(true);

    // Timing pattern alternating along row 6
    for (let c = 8; c <= 24; c++) {
      expect(matrix[6][c]).toBe(c % 2 === 0);
    }
  });

  it('renders a crisp SVG element with quiet zone', () => {
    const svg = renderQrSvg('http://localhost:3000/pass/0123456789abcdef0123456789abcdef', 112);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('viewBox="0 0 37 37"');
    expect(svg).toContain('shape-rendering="crispEdges"');
    expect(svg).toContain('<path d="M');
  });
});
