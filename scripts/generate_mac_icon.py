import os
import subprocess
from PIL import Image, ImageDraw

def create_pos_icon(output_path="build/icon.png"):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    size = 1024
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Standard macOS squircle padding (roughly 824x824 inside 1024x1024 canvas)
    pad = 100
    x0, y0 = pad, pad
    x1, y1 = size - pad, size - pad
    radius = 180

    # Draw rounded rectangle for squircle base with gradient
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    base_draw = ImageDraw.Draw(base)

    # Background gradient: deep slate/indigo to dark navy
    for y in range(y0, y1):
        ratio = (y - y0) / float(y1 - y0)
        # Gradient from #1e293b (30, 41, 59) to #090d16 (9, 13, 22)
        r = int(30 * (1 - ratio) + 9 * ratio)
        g = int(41 * (1 - ratio) + 13 * ratio)
        b = int(59 * (1 - ratio) + 22 * ratio)
        base_draw.line([(x0, y), (x1, y)], fill=(r, g, b, 255))

    # Mask to rounded rectangle
    mask = Image.new("L", (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=255)

    # Composite base with mask onto main image
    img.paste(base, (0, 0), mask)

    # Draw border glow / bezel highlight on squircle
    draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, outline=(56, 189, 248, 90), width=8)
    draw.rounded_rectangle([x0 + 4, y0 + 4, x1 - 4, y1 - 4], radius=radius - 4, outline=(255, 255, 255, 30), width=2)

    # ==========================================
    # POS Terminal & Cash Register Graphic
    # ==========================================

    # Receipt paper spool emerging from top
    receipt_x0 = 430
    receipt_x1 = 594
    receipt_y0 = 230
    receipt_y1 = 360
    draw.rectangle([receipt_x0, receipt_y0, receipt_x1, receipt_y1], fill=(248, 250, 252, 245))
    # Receipt zigzag teeth
    for i in range(receipt_x0, receipt_x1, 16):
        draw.polygon([(i, receipt_y0), (i + 8, receipt_y0 - 10), (i + 16, receipt_y0)], fill=(248, 250, 252, 245))
    # Receipt text lines
    for ly in [260, 285, 310, 335]:
        draw.line([(receipt_x0 + 20, ly), (receipt_x1 - 20, ly)], fill=(148, 163, 184, 200), width=4)

    # Terminal main display body (modern tilted tablet / POS console)
    term_x0 = 260
    term_x1 = 764
    term_y0 = 340
    term_y1 = 660
    term_rad = 36
    draw.rounded_rectangle([term_x0, term_y0, term_x1, term_y1], radius=term_rad, fill=(30, 41, 59, 255), outline=(71, 85, 105, 220), width=6)

    # Screen bezel
    screen_x0 = term_x0 + 24
    screen_x1 = term_x1 - 24
    screen_y0 = term_y0 + 24
    screen_y1 = term_y1 - 24
    draw.rounded_rectangle([screen_x0, screen_y0, screen_x1, screen_y1], radius=20, fill=(15, 23, 42, 255), outline=(51, 65, 85, 180), width=3)

    # Screen Content: POS Dashboard Elements
    # Top status bar on POS screen
    draw.line([(screen_x0 + 20, screen_y0 + 40), (screen_x1 - 20, screen_y0 + 40)], fill=(51, 65, 85, 150), width=2)
    # Emerald green live dot
    draw.ellipse([screen_x0 + 30, screen_y0 + 20, screen_x0 + 46, screen_y0 + 36], fill=(16, 185, 129, 255))
    # Header title line
    draw.line([(screen_x0 + 60, screen_y0 + 28), (screen_x0 + 160, screen_y0 + 28)], fill=(148, 163, 184, 220), width=6)

    # Metric boxes on screen (Sales / Inventory / Active Bill)
    card_x0 = screen_x0 + 24
    card_x1 = screen_x1 - 24
    card_y0 = screen_y0 + 64
    card_y1 = screen_y1 - 24
    draw.rounded_rectangle([card_x0, card_y0, card_x1, card_y1], radius=16, fill=(24, 34, 53, 240), outline=(56, 189, 248, 100), width=2)

    box_w = (card_x1 - card_x0 - 40) // 2
    # Left box: POS Checkout / Register
    bx1_0 = card_x0 + 14
    bx1_1 = bx1_0 + box_w
    by1_0 = card_y0 + 16
    by1_1 = card_y1 - 16
    draw.rounded_rectangle([bx1_0, by1_0, bx1_1, by1_1], radius=12, fill=(15, 23, 42, 200), outline=(16, 185, 129, 120), width=2)
    # Glowing total text bar
    draw.rounded_rectangle([bx1_0 + 16, by1_0 + 20, bx1_1 - 16, by1_0 + 46], radius=6, fill=(16, 185, 129, 230))
    # Items lines
    draw.line([(bx1_0 + 16, by1_0 + 64), (bx1_1 - 24, by1_0 + 64)], fill=(148, 163, 184, 180), width=5)
    draw.line([(bx1_0 + 16, by1_0 + 84), (bx1_1 - 36, by1_0 + 84)], fill=(148, 163, 184, 180), width=5)
    draw.line([(bx1_0 + 16, by1_0 + 104), (bx1_1 - 16, by1_0 + 104)], fill=(16, 185, 129, 200), width=5)

    # Right box: Barcode Scanner & Inventory
    bx2_0 = bx1_1 + 12
    bx2_1 = card_x1 - 14
    by2_0 = by1_0
    by2_1 = by1_1
    draw.rounded_rectangle([bx2_0, by2_0, bx2_1, by2_1], radius=12, fill=(15, 23, 42, 200), outline=(56, 189, 248, 120), width=2)

    # Barcode bars inside right box
    bar_x = bx2_0 + 20
    bar_max = bx2_1 - 20
    bar_y_top = by2_0 + 24
    bar_y_bot = by2_1 - 40
    widths = [6, 3, 8, 4, 10, 3, 5, 8, 4, 7, 3, 9, 4, 6]
    curr_x = bar_x
    for idx, w in enumerate(widths):
        if curr_x + w > bar_max:
            break
        fill_col = (248, 250, 252, 230)
        draw.rectangle([curr_x, bar_y_top, curr_x + w, bar_y_bot], fill=fill_col)
        curr_x += w + (6 if idx % 3 == 0 else 4)

    # Red/Emerald laser scanning line across barcode
    laser_y = (bar_y_top + bar_y_bot) // 2
    draw.line([(bx2_0 + 12, laser_y), (bx2_1 - 12, laser_y)], fill=(239, 68, 68, 240), width=4)

    # Terminal Stand / Base
    stand_top_w = 200
    stand_bot_w = 340
    stand_top_y = term_y1
    stand_bot_y = term_y1 + 100
    draw.polygon([
        ((size - stand_top_w) // 2, stand_top_y),
        ((size + stand_top_w) // 2, stand_top_y),
        ((size + stand_bot_w) // 2, stand_bot_y),
        ((size - stand_bot_w) // 2, stand_bot_y)
    ], fill=(51, 65, 85, 255), outline=(71, 85, 105, 200))

    # Metallic base plate
    base_plate_y = stand_bot_y
    base_plate_h = 24
    draw.rounded_rectangle([(size - 400) // 2, base_plate_y, (size + 400) // 2, base_plate_y + base_plate_h], radius=10, fill=(30, 41, 59, 255), outline=(100, 116, 139, 220), width=3)

    img.save(output_path, "PNG")
    print(f"Master icon saved: {output_path}")
    return output_path

def build_icns(master_png="build/icon.png", output_icns="build/icon.icns"):
    iconset_dir = "build/icon.iconset"
    os.makedirs(iconset_dir, exist_ok=True)

    sizes = [
        ("icon_16x16.png", 16),
        ("icon_16x16@2x.png", 32),
        ("icon_32x32.png", 32),
        ("icon_32x32@2x.png", 64),
        ("icon_128x128.png", 128),
        ("icon_128x128@2x.png", 256),
        ("icon_256x256.png", 256),
        ("icon_256x256@2x.png", 512),
        ("icon_512x512.png", 512),
        ("icon_512x512@2x.png", 1024),
    ]

    master = Image.open(master_png)
    for filename, dim in sizes:
        resized = master.resize((dim, dim), Image.Resampling.LANCZOS)
        resized.save(os.path.join(iconset_dir, filename), "PNG")

    print(f"Generated all icons in {iconset_dir}")

    # Compile with iconutil
    cmd = ["iconutil", "-c", "icns", iconset_dir, "-o", output_icns]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"iconutil failed: {res.stderr}")
    print(f"Successfully compiled macOS ICNS file: {output_icns}")

if __name__ == "__main__":
    png_path = create_pos_icon("build/icon.png")
    build_icns(png_path, "build/icon.icns")
