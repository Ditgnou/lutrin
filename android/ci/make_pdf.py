#!/usr/bin/env python3
"""Fabrique un petit PDF valide de 2 pages (sans dépendance) : python3 make_pdf.py sortie.pdf"""
import sys

def build(pages=2, titre="Partition de test"):
    objs = []
    objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    kids = " ".join(f"{3 + i} 0 R" for i in range(pages))
    objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {pages} >>".encode())
    font_id = 3 + pages * 2
    for i in range(pages):
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {4 + i * 2} 0 R /Resources << /Font << /F1 {font_id} 0 R >> >> >>".encode())
        text = f"BT /F1 36 Tf 80 760 Td ({titre} - page {i + 1}) Tj ET\n"
        for k in range(10):
            y = 650 - k * 60
            for l in range(5):
                text += f"60 {y - l * 8} m 535 {y - l * 8} l S\n"
        objs.append(f"<< /Length {len(text)} >>\nstream\n{text}endstream".encode())
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out = bytearray(b"%PDF-1.4\n")
    offs = []
    for n, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{n} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for o in offs:
        out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)

open(sys.argv[1], "wb").write(build(titre=sys.argv[2] if len(sys.argv) > 2 else "Partition de test"))
