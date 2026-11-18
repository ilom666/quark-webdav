#!/usr/bin/env python3
"""用标准库生成插件图标（渐变圆角方块 + 白色播放三角），无任何依赖。"""
import zlib
import struct
import os
import math

OUT = os.path.join(os.path.dirname(__file__), "..", "extension", "icons")

def write_png(path, w, h, pixels):
    """pixels: list of rows, each row list of (r,g,b,a)"""
    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    raw = b"".join(b"\x00" + b"".join(bytes(px) for px in row) for row in pixels)
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)

def rounded_rect_sdf(x, y, cx, cy, hw, hh, r):
    dx = abs(x - cx) - (hw - r)
    dy = abs(y - cy) - (hh - r)
    dx = max(dx, 0)
    dy = max(dy, 0)
    return math.hypot(dx, dy) - r

def in_triangle(px, py, ax, ay, bx, by, cx, cy):
    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)
    d1 = sign(px, py, ax, ay, bx, by)
    d2 = sign(px, py, bx, by, cx, cy)
    d3 = sign(px, py, cx, cy, ax, ay)
    has_neg = d1 < 0 or d2 < 0 or d3 < 0
    has_pos = d1 > 0 or d2 > 0 or d3 > 0
    return not (has_neg and has_pos)

def render(size, ss=4):
    """渲染 size x size 图标，ss 倍超采样抗锯齿"""
    W = size * ss
    pixels = []
    # 播放三角（相对坐标）
    ax, ay = 0.42, 0.28
    bx, by = 0.42, 0.72
    cx, cy = 0.76, 0.50
    for row in range(size):
        line = []
        for col in range(size):
            r_acc = g_acc = b_acc = a_acc = 0
            for sy in range(ss):
                for sx in range(ss):
                    x = (col * ss + sx + 0.5) / W
                    y = (row * ss + sy + 0.5) / W
                    # 对角渐变 #4f7cff -> #8a5cff
                    t = (x + y) / 2
                    rr = 79 + (138 - 79) * t
                    gg = 124 + (92 - 124) * t
                    bb = 255
                    alpha = 0.0
                    sdf = rounded_rect_sdf(x * W, y * W, W / 2, W / 2, W / 2 - 1, W / 2 - 1, W * 0.22)
                    if sdf <= 0:
                        alpha = 1.0
                    # 播放三角覆盖为白色（带一点边距缩放，避免贴边）
                    s = 0.86  # 三角缩放
                    mx, my = 0.5, 0.5
                    tx = (x - mx) / s + mx
                    ty = (y - my) / s + my
                    if alpha > 0 and in_triangle(tx, ty, ax, ay, bx, by, cx, cy):
                        rr = gg = bb = 255
                    r_acc += rr
                    g_acc += gg
                    b_acc += bb
                    a_acc += alpha * 255
            n = ss * ss
            line.append((round(r_acc / n), round(g_acc / n), round(b_acc / n), round(a_acc / n)))
        pixels.append(line)
    return pixels

os.makedirs(OUT, exist_ok=True)
for size in (16, 48, 128):
    write_png(os.path.join(OUT, f"icon{size}.png"), size, size, render(size))
    print(f"icon{size}.png OK")
