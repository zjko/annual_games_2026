"""
生成设计文档用的城堡预览图（不依赖浏览器）。

  python scripts/render-preview.py

输入：
  - docs/castle.json       服务端 /api/castle 导出的 ASCII 蓝图
  - docs/demo-snapshot.json 大屏 ?demo=1 的演示快照
输出：
  - docs/screenshots/castle-blueprint.png
  - docs/screenshots/playing-demo.png

这是一份“离线效果图”，用于 README / 设计评审；正式画面以浏览器 Canvas 为准。
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SHOTS = DOCS / "screenshots"
SHOTS.mkdir(parents=True, exist_ok=True)

W, H = 1920, 1080
CELL = 26
BOARD_X_LEFT = 64
BOARD_X_RIGHT = 1238
BOARD_Y = 220
PANEL_W = 872
PANEL_H = 900
PANEL_Y = 116
SIDE_W = 180
STRIP_Y = 905

FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
]
FONT_REGULAR = "C:/Windows/Fonts/msyh.ttc"
NUMBER_FONT = "C:/Windows/Fonts/bahnschrift.ttf"

COLORS = {
    "bg": "#060812",
    "panel": "#0D1324",
    "panel2": "#141C34",
    "text": "#F4F6FF",
    "muted": "#8D96B2",
    "gold": "#FFD23F",
    "red": "#FF5A5F",
    "green": "#4CD97B",
    "blue": "#3D9BFF",
    "cyan": "#22D3EE",
    "sky": "#070B17",
    "line": (255, 255, 255, 14),
}

MATERIALS = {
    "#": {"fill": "#C9A66B", "top": "#E8CE9B", "bottom": "#8E7042", "line": "#6F5631"},
    "R": {"fill": "#3E6FD9", "top": "#78A2FF", "bottom": "#27479B", "line": "#AACCFF"},
    "G": {"fill": "#FFD23F", "top": "#FFF2A8", "bottom": "#C99718", "line": "#FFFFFF"},
    "B": {"fill": "#7B6A50", "top": "#9E8A6A", "bottom": "#4E4232", "line": "#C9BCA4"},
}

WINDOWS = [
    (11, 12), (10, 15), (12, 15), (11, 18), (11, 21),
    (6, 15), (16, 15), (6, 20), (16, 20), (2, 18), (20, 18),
]
GATE = (10, 12, 23, 25)
FLAGS = [
    (11, 7, "#FFD23F"), (6, 9, "#FF5A5F"), (16, 9, "#3D9BFF"),
    (2, 11, "#4CD97B"), (20, 11, "#FF7AD9"),
]
SPAWN_COLUMNS = [2, 6, 11, 16, 20]
SHAPES = {
    "single": [(0, 0)],
    "corner": [(0, 0), (1, 0), (1, 1)],
    "bar": [(0, 0), (0, 1), (0, 2)],
    "square": [(0, 0), (1, 0), (0, 1), (1, 1)],
    "diagonal": [(0, 0), (1, 1), (2, 2)],
}


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = ([p for p in FONT_CANDIDATES if "bd" in p] or []) if bold else []
    candidates += [FONT_REGULAR] + FONT_CANDIDATES
    for path in candidates:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def hexrgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def mix(fg: str | tuple[int, int, int], bg: str | tuple[int, int, int], alpha: float):
    fg = hexrgb(fg) if isinstance(fg, str) else fg
    bg = hexrgb(bg) if isinstance(bg, str) else bg
    return tuple(round(fg[i] * alpha + bg[i] * (1 - alpha)) for i in range(3))


def text(draw: ImageDraw.ImageDraw, xy, value: str, size: int, color, anchor="la", bold=False):
    draw.text(xy, str(value), font=font(size, bold), fill=color, anchor=anchor)


def load_castle():
    data = json.loads((DOCS / "castle.json").read_text(encoding="utf-8"))
    rows = data["ascii"].split("\n")
    return rows


def draw_background(img: Image.Image, draw: ImageDraw.ImageDraw):
    # 垂直渐变
    for y in range(H):
        t = y / H
        r = round(6 + 10 * (1 - t))
        g = round(8 + 12 * (1 - t))
        b = round(18 + 28 * (1 - t))
        draw.line([(0, y), (W, y)], fill=(r, g, b))
    # 中央冷光
    glow = Image.new("RGB", (W, H), hexrgb(COLORS["bg"]))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-400, -500, 2320, 900], fill=mix("#4E68BE", COLORS["bg"], 0.16))
    img.paste(Image.blend(img, glow, 0.42), (0, 0))
    # 星点
    random.seed(20261130)
    for _ in range(80):
        x, y = random.randint(0, W), random.randint(0, 360)
        r = random.choice([1, 1, 1, 2])
        a = random.uniform(0.2, 0.65)
        draw.ellipse([x, y, x + r, y + r], fill=mix("#DCE6FF", COLORS["bg"], a))


def draw_header(draw: ImageDraw.ImageDraw, snap):
    text(draw, (48, 34), "2026 年会 · 团队建造", 18, COLORS["muted"], "la", True)
    text(draw, (48, 62), "5v5 堆城堡", 38, COLORS["text"], "la", True)
    text(draw, (48, 108), "每队 5 人 · 共享一块棋盘 · 先堆满城堡者获胜", 17, COLORS["muted"], "la")

    # 计时器
    pill = [845, 30, 1075, 94]
    draw.rounded_rectangle(pill, radius=20, fill=hexrgb("#12182C"), outline=hexrgb("#FFFFFF"), width=1)
    text(draw, ((pill[0] + pill[2]) // 2, 63), "1:36", 40, COLORS["text"], "mm", True)

    text(draw, (W - 48, 54), f"房间 {snap['roomId']}", 16, COLORS["muted"], "ra", True)
    text(draw, (W - 48, 84), "建造进行中", 15, COLORS["green"], "ra", True)


def draw_panel(draw: ImageDraw.ImageDraw, panel_x: int, team, is_left: bool, snap, castle_rows):
    draw.rounded_rectangle(
        [panel_x, PANEL_Y, panel_x + PANEL_W, PANEL_Y + PANEL_H],
        radius=26,
        fill=hexrgb(COLORS["panel"]),
        outline=mix("#FFFFFF", COLORS["panel"], 0.09),
        width=2,
    )
    # 顶部冷光：用逐行混合近似
    for y in range(200):
        alpha = 0.06 * (1 - y / 200)
        draw.line(
            [(panel_x + 2, PANEL_Y + y), (panel_x + PANEL_W - 2, PANEL_Y + y)],
            fill=mix("#5870B4", COLORS["panel"], alpha),
        )

    draw.text((panel_x + 28, PANEL_Y + 18), team["name"], font=font(32, True), fill=hexrgb(COLORS["text"]))
    text(
        draw,
        (panel_x + 28, PANEL_Y + 54),
        f"{len(team['players'])} 人 · 共享棋盘 · 目标 {team['targetCells']} 格",
        15,
        COLORS["muted"],
        "la",
    )
    text(draw, (panel_x + PANEL_W - 28, PANEL_Y + 24), "建造中", 15, COLORS["muted"], "ra", True)

    # 进度条
    bar_x, bar_y, bar_w = panel_x + 28, PANEL_Y + 82, PANEL_W - 56
    draw.rounded_rectangle([bar_x, bar_y, bar_x + bar_w, bar_y + 8], radius=4, fill=mix("#FFFFFF", COLORS["panel"], 0.075))
    fill_w = max(4, round(bar_w * team["coverage"] / 100))
    draw.rounded_rectangle([bar_x, bar_y, bar_x + fill_w, bar_y + 8], radius=4, fill=hexrgb("#5C8DFF"))
    draw.ellipse([bar_x + fill_w - 7, bar_y - 1, bar_x + fill_w + 1, bar_y + 11], fill=hexrgb("#8AB0FF"))

    board_x = BOARD_X_LEFT if is_left else BOARD_X_RIGHT
    side_x = board_x + BOARD_W + 18 if is_left else panel_x + 28
    draw_board(draw, board_x, BOARD_Y, team, castle_rows, snap)
    draw_side_stats(draw, side_x, BOARD_Y, team)
    draw_player_strip(draw, panel_x + 28, STRIP_Y, team)


BOARD_W = 23 * CELL


def draw_board(draw: ImageDraw.ImageDraw, bx: int, by: int, team, castle_rows, snap):
    # 外框
    draw.rounded_rectangle(
        [bx - 7, by - 7, bx + BOARD_W + 7, by + 26 * CELL + 7],
        radius=18,
        fill=hexrgb("#03050C"),
        outline=mix("#FFFFFF", "#03050C", 0.1),
        width=2,
    )
    draw.rounded_rectangle(
        [bx, by, bx + BOARD_W, by + 26 * CELL],
        radius=12,
        fill=hexrgb(COLORS["sky"]),
    )

    board = team["board"]
    # 星星
    random.seed(20260214)
    for _ in range(35):
        sx = bx + random.randint(0, BOARD_W)
        sy = by + random.randint(0, 8 * CELL)
        draw.ellipse([sx, sy, sx + 1, sy + 1], fill=mix("#DCE6FF", COLORS["sky"], 0.5))

    # 蓝图 + 已落定
    for y in range(26):
        row = castle_rows[y]
        for x in range(23):
            ch = row[x]
            value = board[y * 23 + x]
            px, py = bx + x * CELL, by + y * CELL
            if ch != "." and value == 0:
                m = MATERIALS[ch]
                draw.rectangle(
                    [px + 1, py + 1, px + CELL - 2, py + CELL - 2],
                    fill=mix(m["fill"], COLORS["sky"], 0.11 if ch == "R" else 0.065),
                )
                line_color = mix("#78A2FF" if ch == "R" else "#E8CE9B", COLORS["sky"], 0.22)
                if x == 0 or castle_rows[y][x - 1] == ".":
                    draw.line([(px, py), (px, py + CELL)], fill=line_color)
                if x == 22 or castle_rows[y][x + 1] == ".":
                    draw.line([(px + CELL - 1, py), (px + CELL - 1, py + CELL)], fill=line_color)
                if y == 0 or castle_rows[y - 1][x] == ".":
                    draw.line([(px, py), (px + CELL, py)], fill=line_color)
                if y == 25 or castle_rows[y + 1][x] == ".":
                    draw.line([(px, py + CELL - 1), (px + CELL, py + CELL - 1)], fill=line_color)
            elif ch != "." and value != 0:
                draw_castle_cell(draw, px, py, ch, value, y)
            elif ch == "." and value != 0:
                draw_waste_cell(draw, px, py, value)

    # 网格
    grid_color = mix("#AABEFF", COLORS["sky"], 0.055)
    for c in range(1, 23):
        draw.line([(bx + c * CELL, by), (bx + c * CELL, by + 26 * CELL)], fill=grid_color)
    for r in range(1, 26):
        draw.line([(bx, by + r * CELL), (bx + BOARD_W, by + r * CELL)], fill=grid_color)

    # 装饰
    draw_details(draw, bx, by, board, castle_rows)

    # 吊塔标记
    for player in team["players"]:
        col = SPAWN_COLUMNS[player["slot"]]
        px = bx + (col - 1) * CELL
        draw.rounded_rectangle([px, by - 9, px + 3 * CELL, by - 6], radius=2, fill=hexrgb(player["color"]))
        draw.polygon(
            [(bx + col * CELL + CELL // 2, by - 2), (bx + col * CELL + CELL // 2 - 5, by - 9), (bx + col * CELL + CELL // 2 + 5, by - 9)],
            fill=hexrgb(player["color"]),
        )

    # ghost / active
    for piece in team.get("active", []):
        color = hexrgb(team["players"][piece["colorIndex"]]["color"])
        for c in piece["ghost"]:
            px, py = bx + c["x"] * CELL, by + c["y"] * CELL
            draw.rectangle([px + 2, py + 2, px + CELL - 3, py + CELL - 3], outline=mix(color, COLORS["sky"], 0.5), width=1)
        for c in piece["cells"]:
            px, py = bx + c["x"] * CELL, by + c["y"] * CELL
            draw.rounded_rectangle([px + 1, py + 1, px + CELL - 2, py + CELL - 2], radius=4, fill=mix(color, COLORS["sky"], 0.25))
            draw.rounded_rectangle([px + 2, py + 2, px + CELL - 3, py + CELL - 3], radius=5, fill=color, outline=(255, 255, 255), width=1)
            draw.rectangle([px + 4, py + 4, px + CELL - 5, py + 6], fill=mix("#FFFFFF", color, 0.3))


def draw_castle_cell(draw: ImageDraw.ImageDraw, px: int, py: int, ch: str, value: int, y: int):
    m = MATERIALS[ch]
    player = ["#FF5A5F", "#FFD23F", "#3D9BFF", "#F4F4F8", "#4CD97B"][(value - 1) % 5]
    draw.rounded_rectangle([px + 1, py + 1, px + CELL - 2, py + CELL - 2], radius=3, fill=hexrgb(m["fill"]))
    draw.rectangle([px + 3, py + 2, px + CELL - 4, py + 3], fill=hexrgb(m["top"]))
    draw.rectangle([px + 3, py + CELL - 5, px + CELL - 4, py + CELL - 3], fill=hexrgb(m["bottom"]))
    if ch == "#":
        draw.line([(px + 2, py + 14), (px + CELL - 2, py + 14)], fill=mix(m["line"], m["fill"], 0.5))
        joint = px + (CELL * 0.36 if (px + y) % 2 == 0 else CELL * 0.64)
        draw.line([(joint, py + 14), (joint, py + CELL - 3)], fill=mix(m["line"], m["fill"], 0.5))
    elif ch == "R":
        draw.line([(px + 3, py + CELL - 6), (px + CELL - 6, py + 3)], fill=mix(m["line"], m["fill"], 0.55), width=1)
    elif ch == "G":
        draw.ellipse([px + CELL // 2 - 2, py + CELL // 2 - 2, px + CELL // 2 + 2, py + CELL // 2 + 2], fill=(255, 255, 255))
    draw.rounded_rectangle([px + 4, py + CELL - 4, px + CELL - 5, py + CELL - 2], radius=1, fill=hexrgb(player))


def draw_waste_cell(draw: ImageDraw.ImageDraw, px: int, py: int, value: int):
    player = ["#FF5A5F", "#FFD23F", "#3D9BFF", "#F4F4F8", "#4CD97B"][(value - 1) % 5]
    draw.rounded_rectangle([px + 1, py + 1, px + CELL - 2, py + CELL - 2], radius=3, fill=hexrgb("#454B60"))
    draw.rectangle([px + 3, py + 2, px + CELL - 4, py + 3], fill=hexrgb("#5A627A"))
    draw.rectangle([px + 3, py + CELL - 5, px + CELL - 4, py + CELL - 3], fill=hexrgb("#2E3344"))
    draw.line([(px + 5, py + 6), (px + CELL - 8, py + CELL - 7)], fill=hexrgb("#0E121C"))
    draw.line([(px + CELL - 9, py + 9), (px + 9, py + CELL - 9)], fill=hexrgb("#0E121C"))
    draw.ellipse([px + CELL - 9, py + 5, px + CELL - 4, py + 10], fill=hexrgb(player))


def draw_details(draw: ImageDraw.ImageDraw, bx: int, by: int, board, castle_rows):
    def filled(x, y):
        return 0 <= x < 23 and 0 <= y < 26 and board[y * 23 + x] != 0

    for x, y in WINDOWS:
        if not filled(x, y):
            continue
        px, py = bx + x * CELL, by + y * CELL
        draw.rounded_rectangle(
            [px + 7, py + 6, px + CELL - 7, py + CELL - 6],
            radius=5,
            fill=hexrgb("#101A34"),
            outline=mix("#FFD23F", "#101A34", 0.55),
            width=1,
        )
        draw.line([(px + CELL // 2, py + 8), (px + CELL // 2, py + CELL - 8)], fill=hexrgb("#78AAFF"))

    gx0, gx1, gy0, gy1 = GATE
    if all(filled(x, y) for y in range(gy0, gy1 + 1) for x in range(gx0, gx1 + 1)):
        gx, gy = bx + gx0 * CELL, by + gy0 * CELL
        gw, gh = (gx1 - gx0 + 1) * CELL, (gy1 - gy0 + 1) * CELL
        draw.rounded_rectangle(
            [gx + 5, gy + 4, gx + gw - 5, gy + gh - 4],
            radius=18,
            fill=hexrgb("#090E1C"),
            outline=mix("#FFD23F", "#090E1C", 0.7),
            width=2,
        )
        for i in range(1, 5):
            lx = gx + 5 + (gw - 10) * i / 5
            draw.line([(lx, gy + 8), (lx, gy + gh - 4)], fill=mix("#FFD23F", "#090E1C", 0.28))

    for x, y, color in FLAGS:
        if not filled(x, y + 1):
            continue
        px, py = bx + x * CELL + CELL // 2, by + y * CELL
        draw.line([(px, py + CELL), (px, py + 3)], fill=mix("#E6EBFF", "#070B17", 0.7), width=1)
        draw.polygon([(px + 1, py + 3), (px + 15, py + 7), (px + 1, py + 12)], fill=hexrgb(color))


def draw_side_stats(draw: ImageDraw.ImageDraw, side_x: int, by: int, team):
    cx = side_x + SIDE_W // 2
    text(draw, (cx, by + 18), "城堡完整度", 14, COLORS["muted"], "mm", True)
    r = 62
    box = [cx - r, by + 112 - r, cx + r, by + 112 + r]
    draw.arc(box, start=0, end=360, fill=mix("#FFFFFF", COLORS["panel"], 0.08), width=14)
    end = -90 + 360 * team["coverage"] / 100
    draw.arc(box, start=-90, end=end, fill=hexrgb("#6E9BFF"), width=14)
    text(draw, (cx - 4, by + 110), f"{team['coverage']:.1f}", 38, COLORS["text"], "mm", True)
    text(draw, (cx + 52, by + 114), "%", 16, COLORS["muted"], "lm", True)

    rows = [
        ("正确砖块", str(team["correctCells"]), COLORS["text"]),
        ("废料砖块", str(team["wasteCells"]), COLORS["red"] if team["wasteCells"] else COLORS["muted"]),
        ("剩余目标", str(max(0, team["targetCells"] - team["correctCells"])), COLORS["muted"]),
    ]
    for i, (label, value, color) in enumerate(rows):
        y = by + 226 + i * 48
        text(draw, (side_x + 6, y), label, 13, COLORS["muted"], "la")
        text(draw, (side_x + SIDE_W - 6, y), value, 25, color, "ra", True)
        draw.line([(side_x + 6, y + 18), (side_x + SIDE_W - 6, y + 18)], fill=mix("#FFFFFF", COLORS["panel"], 0.055))

    total = team["correctCells"] + team["wasteCells"]
    accuracy = 100 if total == 0 else round(team["correctCells"] / total * 100)
    text(draw, (side_x + 6, by + 400), "落砖精准度", 13, COLORS["muted"], "la")
    text(draw, (side_x + SIDE_W - 6, by + 400), f"{accuracy}%", 24, COLORS["green"], "ra", True)
    text(draw, (cx, by + 458), f"目标 {team['targetCells']} 格", 13, COLORS["muted"], "ma", True)


def draw_player_strip(draw: ImageDraw.ImageDraw, x: int, y: int, team):
    gap = 8
    chip_w = (872 - 56 - gap * 4) / 5
    for i, player in enumerate(team["players"]):
        cx = x + i * (chip_w + gap)
        draw.rounded_rectangle(
            [cx, y, cx + chip_w, y + 100],
            radius=12,
            fill=hexrgb(COLORS["panel2"]),
            outline=mix(player["color"], COLORS["panel2"], 0.34),
            width=1,
        )
        draw.ellipse([cx + 9, y + 13, cx + 20, y + 24], fill=hexrgb(player["color"]))
        text(draw, (cx + 26, y + 10), player["name"], 15, COLORS["text"], "la", True)
        text(draw, (cx + 12, y + 38), f"城堡 {player['correctCells']} · 废料 {player['wasteCells']}", 11, COLORS["muted"], "la")
        text(draw, (cx + 12, y + 58), f"完美 {player['perfectBricks']} · 屋顶 {player['roofCells']}", 10, COLORS["muted"], "la")
        text(draw, (cx + chip_w - 8, y + 7), "下一块", 9, COLORS["muted"], "ra")
        draw_mini_piece(draw, cx + chip_w - 24, y + 30, player["nextKey"], player["color"])


def draw_mini_piece(draw: ImageDraw.ImageDraw, cx: float, cy: float, key: str, color: str):
    cells = SHAPES.get(key, SHAPES["single"])
    size = 6
    max_x = max(c[0] for c in cells)
    max_y = max(c[1] for c in cells)
    ox = cx - (max_x + 1) * size / 2
    oy = cy - (max_y + 1) * size / 2
    for c in cells:
        px, py = ox + c[0] * size, oy + c[1] * size
        draw.rounded_rectangle([px + 1, py + 1, px + size - 1, py + size - 1], radius=1, fill=hexrgb(color))


def draw_events(draw: ImageDraw.ImageDraw, snap):
    by_team = {0: [], 1: []}
    for event in snap["events"]:
        by_team[event["team"]].append(event)
    for team, events in by_team.items():
        center = 36 + PANEL_W / 2 if team == 0 else 1012 + PANEL_W / 2
        for i, event in enumerate(events[-3:]):
            y = BOARD_Y + 26 + i * 44
            color = event.get("color") or COLORS["gold"]
            if event["kind"] == "milestone":
                color = COLORS["gold"]
            w = 230
            draw.rounded_rectangle(
                [center - w / 2, y - 17, center + w / 2, y + 17],
                radius=17,
                fill=hexrgb("#080B14"),
                outline=mix(color, "#080B14", 0.7),
                width=1,
            )
            text(draw, (center, y), event["text"], 17, color, "mm", True)


def draw_vs(draw: ImageDraw.ImageDraw):
    x, y, w, h = 932, 200, 56, 816
    draw.rounded_rectangle([x, y, x + w, y + h], radius=28, fill=mix("#FFFFFF", COLORS["panel"], 0.06), outline=mix("#FFFFFF", COLORS["panel"], 0.08))
    text(draw, (x + w / 2, 540), "VS", 60, COLORS["text"], "mm", True)
    draw.line([(x + w / 2, 610), (x + w / 2, 730)], fill=mix("#FFFFFF", COLORS["panel"], 0.16), width=2)


def draw_bottom(draw: ImageDraw.ImageDraw, snap):
    text(draw, (W / 2, 1057), snap["message"], 19, COLORS["muted"], "mm")


def render_playing():
    castle_rows = load_castle()
    snap = json.loads((DOCS / "demo-snapshot.json").read_text(encoding="utf-8"))
    img = Image.new("RGB", (W, H), hexrgb(COLORS["bg"]))
    draw = ImageDraw.Draw(img)
    draw_background(img, draw)
    draw_header(draw, snap)
    draw_panel(draw, 36, snap["teams"][0], True, snap, castle_rows)
    draw_panel(draw, 1012, snap["teams"][1], False, snap, castle_rows)
    draw_vs(draw)
    draw_events(draw, snap)
    draw_bottom(draw, snap)
    out = SHOTS / "playing-demo.png"
    img.save(out)
    print("wrote", out)


def render_blueprint():
    castle_rows = load_castle()
    cell = 30
    bw, bh = 23 * cell, 26 * cell
    img_w, img_h = 1080, 1120
    img = Image.new("RGB", (img_w, img_h), hexrgb("#070A14"))
    draw = ImageDraw.Draw(img)
    for y in range(img_h):
        t = y / img_h
        draw.line([(0, y), (img_w, y)], fill=(round(7 + 5 * (1 - t)), round(10 + 7 * (1 - t)), round(20 + 12 * (1 - t))))

    text(draw, (img_w / 2, 48), "5v5 堆城堡 · 目标蓝图", 40, COLORS["text"], "ma", True)
    text(draw, (img_w / 2, 102), "23 × 26 棋盘 · 城堡 21 × 18 · 296 个目标格 · 不保留地面", 18, COLORS["muted"], "ma")
    ox, oy = (img_w - bw) // 2, 150

    for y in range(26):
        for x in range(23):
            ch = castle_rows[y][x]
            px, py = ox + x * cell, oy + y * cell
            draw.rectangle([px, py, px + cell - 1, py + cell - 1], fill=mix("#FFFFFF", "#070A14", 0.025) if ch == "." else mix(MATERIALS[ch]["fill"], "#070A14", 0.88))
            draw.rectangle([px, py, px + cell - 1, py + 2], fill=mix("#FFFFFF", "#070A14", 0.06))
            if ch != ".":
                draw.rectangle([px + 1, py + 1, px + cell - 2, py + cell - 2], fill=hexrgb(MATERIALS[ch]["fill"]))
                draw.rectangle([px + 3, py + 2, px + cell - 4, py + 4], fill=hexrgb(MATERIALS[ch]["top"]))
                draw.rectangle([px + 3, py + cell - 5, px + cell - 4, py + cell - 3], fill=hexrgb(MATERIALS[ch]["bottom"]))
                if ch == "#":
                    draw.line([(px + 2, py + cell * 0.55), (px + cell - 2, py + cell * 0.55)], fill=mix(MATERIALS[ch]["line"], MATERIALS[ch]["fill"], 0.55))
                elif ch == "R":
                    draw.line([(px + 3, py + cell - 6), (px + cell - 6, py + 3)], fill=mix("#AACCFF", MATERIALS[ch]["fill"], 0.6))
            draw.rectangle([px, py, px + cell - 1, py + cell - 1], outline=mix("#FFFFFF", "#070A14", 0.06))

    # 图例
    legend_y = oy + bh + 34
    items = [
        ("#", "石墙", "#C9A66B"),
        ("R", "蓝屋顶", "#3E6FD9"),
        ("G", "金色塔尖", "#FFD23F"),
        ("B", "深色基座", "#7B6A50"),
    ]
    total_w = 170 * len(items)
    lx = (img_w - total_w) / 2
    for i, (_, label, color) in enumerate(items):
        x = lx + i * 170
        draw.rounded_rectangle([x, legend_y, x + 24, legend_y + 24], radius=5, fill=hexrgb(color))
        text(draw, (x + 34, legend_y + 12), label, 17, COLORS["text"], "lm")
    text(draw, (img_w / 2, legend_y + 62), "5 种可旋转砖块：单砖 / 角砖 / 竖砖 / 方砖 / 斜砖", 16, COLORS["muted"], "ma")

    out = SHOTS / "castle-blueprint.png"
    img.save(out)
    print("wrote", out)


if __name__ == "__main__":
    render_blueprint()
    render_playing()
