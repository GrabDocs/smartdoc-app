import fs from 'fs';
import path from 'path';

const source = fs.readFileSync(
  path.join(__dirname, '../../components/ChatReceiptTicks.tsx'),
  'utf8',
);

describe('ChatReceiptTicks styling', () => {
  it('keeps sent and delivered ticks white without a pill', () => {
    expect(source).toContain("color: '#FFFFFF'");
    expect(source).not.toMatch(/readWrap/);
    expect(source).not.toMatch(/backgroundColor:\s*'#FFFFFF'/);
  });

  it('turns read ticks blue at timestamp size', () => {
    expect(source).toContain("color: '#7DD3FC'");
    expect(source).toMatch(/fontSize:\s*11/);
    expect(source).toMatch(/lineHeight:\s*14/);
  });
});
