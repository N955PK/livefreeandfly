"""Pack one-degree land tiles into ten-degree files indexed by local ID."""
import struct
import sys
from pathlib import Path

out = Path(__file__).resolve().parents[1] / 'app/atlas'
out.mkdir(exist_ok=True)
with open(sys.argv[1], 'rb') as src:
    for y in range(-90,90,10):
        blocks = [bytearray() for _ in range(36)]
        for j in range(10):
            for i in range(360):
                n, = struct.unpack('<I',src.read(4))
                if n:
                    blocks[i//10].extend(struct.pack('<BI',10*j+i%10,n))
                    data=src.read(n)
                    assert len(data)==n
                    blocks[i//10].extend(data)
        for i, block in enumerate(blocks):
            # A zero byte distinguishes water-only blocks from a failed fetch.
            (out/f'c{i*10-180}_{y}.bin').write_bytes(block or b'\0')
    assert not src.read(1)
