#!/usr/bin/env python3
"""
Modular Dingzi User Guide & Live Logins PDF Generator.
Reads DINGZI-USER-GUIDE.md (plus optional local CLOUD-ADMIN-CREDENTIALS.txt if present)
and renders a clean, brand-styled A4 PDF using Dingzi's Electric Violet (#6236FF),
Midnight Indigo (#17132E), and Volt Lime (#C8FF42) tokens.
"""
import os
import re
import sys
from datetime import datetime
import pymupdf as fitz

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GUIDE_MD = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'DINGZI-USER-GUIDE.md')
OUT_PDF = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'DINGZI-USER-GUIDE-AND-LOGINS.pdf')
CREDS_TXT = os.path.join(ROOT, 'CLOUD-ADMIN-CREDENTIALS.txt')

PAGE = fitz.paper_rect('a4')
LEFT, RIGHT, TOP, BOTTOM = 42, 42, 54, 46
WIDTH = PAGE.width - LEFT - RIGHT

VIOLET = (0.384, 0.212, 1.0)      # #6236FF
INDIGO = (0.090, 0.075, 0.180)    # #17132E
LIME = (0.784, 1.0, 0.259)        # #C8FF42
SLATE = (0.341, 0.314, 0.478)     # #57507A
MIST = (0.965, 0.961, 0.988)      # #F6F5FC
BORDER = (0.898, 0.886, 0.949)    # #E5E2F2
WHITE = (1.0, 1.0, 1.0)

doc = fitz.open()
page = None
y = TOP
page_num = 0
DATE_LABEL = datetime.now().strftime('%d %B %Y')

def sanitize_latin(text: str) -> str:
    # Strip markdown bold/code wrappers and replace non-latin glyphs gracefully for built-in Helvetica
    clean = re.sub(r'\*\*(.*?)\*\*', r'\1', text)
    clean = re.sub(r'`([^`]*)`', r'\1', clean)
    clean = clean.replace('—', '-').replace('–', '-').replace('→', '->').replace('·', '|').replace('…', '...')
    clean = re.sub(r'[^\x20-\x7E\n]', '', clean)
    return clean.strip()

def add_page():
    global page, y, page_num
    page = doc.new_page(width=PAGE.width, height=PAGE.height)
    page_num += 1
    page.draw_rect(fitz.Rect(0, 0, PAGE.width, 24), color=None, fill=INDIGO)
    page.draw_rect(fitz.Rect(0, 24, PAGE.width, 26.5), color=None, fill=VIOLET)
    page.insert_text((LEFT, 16), 'dingzi  |  HOSPITALITY OPERATING PLATFORM', fontsize=7.5, fontname='hebo', color=WHITE)
    page.insert_text((PAGE.width - RIGHT - 98, 16), 'USER GUIDE & LOGINS', fontsize=7.5, fontname='hebo', color=LIME)
    page.insert_text((LEFT, PAGE.height - 22), f'Updated {DATE_LABEL}  |  dingzi Production Operations Manual', fontsize=7.5, fontname='helv', color=SLATE)
    page.insert_text((PAGE.width - RIGHT - 18, PAGE.height - 22), str(page_num), fontsize=8, fontname='hebo', color=VIOLET)
    y = TOP

def ensure(h: float):
    if page is None or y + h > PAGE.height - BOTTOM:
        add_page()

def write_box(text: str, size=9.0, color=INDIGO, bold=False, indent=0, after=5, bg=None):
    global y
    text = sanitize_latin(text)
    if not text:
        return
    font = 'hebo' if bold else 'helv'
    chars_per_line = max(20, int((WIDTH - indent - 8) / (size * 0.50)))
    est_lines = sum(max(1, (len(line) + chars_per_line - 1) // chars_per_line) for line in text.split('\n'))
    est_h = est_lines * size * 1.38 + (10 if bg else 0)
    ensure(min(est_h + after, PAGE.height - TOP - BOTTOM))
    box_top = y
    pad = 6 if bg else 0
    rect = fitz.Rect(LEFT + indent + pad, y + pad, PAGE.width - RIGHT - pad, PAGE.height - BOTTOM)
    spare = page.insert_textbox(rect, text, fontsize=size, fontname=font, color=color, lineheight=1.28)
    if spare < 0:
        add_page()
        box_top = y
        rect = fitz.Rect(LEFT + indent + pad, y + pad, PAGE.width - RIGHT - pad, PAGE.height - BOTTOM)
        spare = page.insert_textbox(rect, text, fontsize=size, fontname=font, color=color, lineheight=1.28)
    used_h = max(size * 1.4, (rect.height - max(0, spare)) + pad * 2)
    if bg:
        bg_rect = fitz.Rect(LEFT + indent, box_top, PAGE.width - RIGHT, box_top + used_h)
        page.draw_rect(bg_rect, color=BORDER, fill=bg, width=0.6)
        page.insert_textbox(rect, text, fontsize=size, fontname=font, color=color, lineheight=1.28)
    y = box_top + used_h + after

def write_heading(text: str, level: int):
    global y
    text = sanitize_latin(text)
    if level == 1:
        ensure(42)
        page.draw_rect(fitz.Rect(LEFT, y, LEFT + 5, y + 26), color=None, fill=LIME)
        page.insert_text((LEFT + 14, y + 19), text, fontsize=19, fontname='hebo', color=INDIGO)
        y += 34
    elif level == 2:
        ensure(28)
        page.draw_line((LEFT, y), (PAGE.width - RIGHT, y), color=BORDER, width=0.7)
        y += 8
        page.insert_text((LEFT, y + 12), text, fontsize=12.5, fontname='hebo', color=VIOLET)
        y += 22
    else:
        ensure(20)
        page.insert_text((LEFT, y + 10), text, fontsize=10.2, fontname='hebo', color=INDIGO)
        y += 17

with open(GUIDE_MD, 'r', encoding='utf-8') as f:
    lines = f.read().splitlines()

add_page()
for raw in lines:
    line = raw.strip()
    if not line or line == '---':
        continue
    if line.startswith('# '):
        write_heading(line[2:], 1)
    elif line.startswith('## '):
        write_heading(line[3:], 2)
    elif line.startswith('### '):
        write_heading(line[4:], 3)
    elif line.startswith('|') and re.match(r'^\|[\s:-]+\|', line):
        continue
    elif line.startswith('|'):
        cells = [sanitize_latin(c) for c in line.strip('|').split('|')]
        row_text = '  |  '.join(c for c in cells if c)
        write_box(row_text, size=8.2, color=INDIGO, indent=4, after=3, bg=MIST)
    elif line.startswith('- ') or re.match(r'^\d+\.\s+', line):
        write_box('* ' + re.sub(r'^(- |\d+\.\s+)', '', line), size=8.8, color=INDIGO, indent=10, after=3)
    else:
        write_box(line, size=9.0, color=SLATE, indent=0, after=5)

if os.path.exists(CREDS_TXT):
    with open(CREDS_TXT, 'r', encoding='utf-8') as cf:
        creds_content = cf.read().strip()
    if creds_content:
        add_page()
        write_heading('Live Cloud Portal URLs & Admin Credentials', 2)
        write_box(creds_content, size=8.3, color=INDIGO, indent=0, after=6, bg=MIST)

doc.save(OUT_PDF)
doc.close()
print(f'Rendered {OUT_PDF} ({page_num} pages)')
