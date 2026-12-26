"""Draws architecture.svg, ai.svg and order.svg in docs/images. Letters become shapes, so the pictures look the same on every device.
Usage: python scripts/pictures.py, with fonttools and brotli installed."""
import json
import subprocess
from xml.sax.saxutils import escape

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

NEEL, DEEP, INK, SOFT = "#0b4650", "#07343c", "#0b3a43", "#3b5a61"
HALDI, PLATE, PALE, MIST = "#f5b31b", "#f8fafa", "#f2f7f7", "#b9d0d4"
LAL, CORAL, DHANIYA = "#b82c15", "#ff9c86", "#2a7338"
STYLES = {"title": (800, 125), "head": (800, 112), "strong": (700, 100), "text": (500, 100), "code": (600, 94)}
METAL = [(0, "#97a6aa"), (4, "#d9e1e3"), (30, "#f3f7f7"), (62, "#e4eaeb"), (94, "#c3cdd0"), (100, "#95a4a8")]

THINKS = (("Main", "gemini-3.5-flash-lite"), ("Next", "gemini-3.1-flash-lite"), ("Next", "gemini-3.8-flash"), ("Next", "gemini-4-hydrogen"), ("Backup", "gpt-oss-120b on Groq"))
HEARS = (("Main", "gemini-3.1-flash-lite"), ("Next", "gemini-3.5-flash-lite"), ("Backup", "whisper-large-v3 on Groq"))
SPEAKS = (("Main", "gemini-3.8-flash-lite-tts"), ("Next", "gemini-3.8-flash-tts"), ("Backup", "the browser’s own voice"))


def kerning(font):
    pairs, table, order = {}, font["GPOS"].table, font.getGlyphOrder()
    wanted = {i for f in table.FeatureList.FeatureRecord if f.FeatureTag == "kern" for i in f.Feature.LookupListIndex}
    for i in sorted(wanted):
        for sub in table.LookupList.Lookup[i].SubTable:
            sub = getattr(sub, "ExtSubTable", sub)
            if sub.LookupType != 2:
                continue
            for n, left in enumerate(sub.Coverage.glyphs):
                if sub.Format == 1:
                    found = ((r.SecondGlyph, r.Value1) for r in sub.PairSet[n].PairValueRecord)
                else:
                    row = sub.Class1Record[sub.ClassDef1.classDefs.get(left, 0)].Class2Record
                    found = ((g, row[sub.ClassDef2.classDefs.get(g, 0)].Value1) for g in order)
                for right, value in found:
                    pairs.setdefault((left, right), getattr(value, "XAdvance", 0) or 0)
    return pairs


class Face:
    def __init__(self, name):
        weight, width = STYLES[name]
        self.key, self.parts = "abcde"[list(STYLES).index(name)], []
        for file in ("anek-latin", "anek-rupee"):
            font = instantiateVariableFont(TTFont(f"src/fonts/{file}.woff2"), {"wght": weight, "wdth": width})
            self.parts.append((font.getBestCmap(), font.getGlyphSet(), kerning(font) if file == "anek-latin" else {}))

    def lay(self, text):
        at, last, out = 0, None, []
        for char in text:
            part = next(p for p in self.parts if ord(char) in p[0])
            glyph = part[0][ord(char)]
            at += part[2].get((last, glyph), 0)
            out.append((f"{self.key}{ord(char):x}", part[1][glyph], at))
            at, last = at + part[1][glyph].width, glyph
        return out, at


FACES = {name: Face(name) for name in STYLES}
TOO_WIDE = []


def art(code):
    script = "import{renderToStaticMarkup as r}from'react-dom/server';import{createElement as h}from'react';import*as a from'./src/ui/art';console.log(JSON.stringify([" + code + "].map(e=>r(e))))"
    return json.loads(subprocess.run(["bun", "-e", script], capture_output=True, check=True, text=True).stdout)


class Picture:
    def __init__(self, width, height, title, about):
        self.size, self.title, self.about, self.shapes, self.out = (width, height), title, about, {}, []

    def add(self, markup):
        self.out.append(markup)

    def rect(self, x, y, w, h, fill, r=12, more=""):
        self.add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" {more}/>')

    def line(self, path, color=HALDI, width=4, more=""):
        self.add(f'<path d="{path}" fill="none" stroke="{color}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round" {more}/>')

    def down(self, x, y, color=HALDI, edge=INK):
        self.add(f'<path d="M{x - 15} {y - 11}h30l-15 22z" fill="{color}" stroke="{edge}" stroke-width="3" stroke-linejoin="round"/>')

    def text(self, x, y, words, size=18, style="text", fill=INK, anchor="start", most=None):
        glyphs, length = FACES[style].lay(words)
        scale = size / 2000
        width = length * scale
        if most and width > most:
            TOO_WIDE.append(f"{words!r} is {width:.0f} wide, room for {most}")
        x -= {"start": 0, "middle": width / 2, "end": width}[anchor]
        uses = []
        for name, shape, at in glyphs:
            if name not in self.shapes:
                pen = SVGPathPen(shape.glyphSet, ntos=lambda v: str(round(v)))
                shape.draw(pen)
                self.shapes[name] = pen.getCommands()
            if self.shapes[name]:
                uses.append(f'<use href="#{name}" x="{round(at)}"/>')
        self.add(f'<g fill="{fill}" transform="translate({x:.1f} {y}) scale({scale:.5f} -{scale:.5f})">{"".join(uses)}</g>')
        return width

    def lines(self, x, y, rows, step=24, **how):
        for i, row in enumerate(rows):
            self.text(x, y + i * step, row, **how)

    def chip(self, x, y, words, size=16, fill=INK, color=PALE, pad=11, h=30, style="code"):
        width = FACES[style].lay(words)[1] * size / 2000 + 2 * pad
        self.rect(round(x, 1), y, round(width, 1), h, fill, 8)
        self.text(x + pad, y + h / 2 + size * 0.32, words, size, style, color)
        return width

    def call(self, x, y, method, path, most):
        colors = {"GET": ("#cfe5d3", "#14532d"), "POST": (HALDI, "#3a2a00"), "ANY": (INK, PALE)}[method.split()[0]]
        self.rect(x, y - 15, 46, 19.5, colors[0], 6)
        self.text(x + 23, y, method, 13.5, "strong", colors[1], "middle", 44)
        self.text(x + 54, y, path, 16.5, "code", INK, most=most - 54)

    def models(self, x, y, rows):
        colors = {"Main": (HALDI, "#3a2a00"), "Next": ("#2f6b75", PALE), "Backup": (MIST, INK)}
        for i, (role, name) in enumerate(rows):
            fill, color = colors[role]
            self.rect(x, y - 17 + i * 28, 66, 23, fill, 7)
            self.text(x + 33, y - 1 + i * 28, role, 14.5, "strong", color, "middle", 62)
            self.text(x + 76, y + i * 28, name, 18, "code", PALE, most=260)

    def bowl(self, svg, x, y, size):
        self.add(f'<ellipse cx="{x + size / 2}" cy="{y + size * 0.97}" rx="{size * 0.42}" ry="{size * 0.1}" fill="{DEEP}"/>')
        self.put(svg, x, y, size)

    def put(self, svg, x, y, size, color=INK):
        inner = svg.replace("<svg ", f'<svg x="{x}" y="{y}" color="{color}" ', 1)
        for name, value in (("width", size), ("height", size)):
            head, _, rest = inner.partition(f' {name}="')
            inner = f'{head} {name}="{value}"{rest[rest.index(chr(34)) + 1:]}'
        self.add(inner.replace("currentColor", color).replace("var(--haldi)", HALDI))

    def save(self, file):
        w, h = self.size
        stops = "".join(f'<stop offset="{at}%" stop-color="{c}"/>' for at, c in METAL)
        shapes = "".join(f'<path id="{n}" d="{d}"/>' for n, d in self.shapes.items() if d)
        defs = f'<defs><linearGradient id="metal">{stops}</linearGradient>{shapes}</defs>'
        head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img" aria-labelledby="t d"><title id="t">{escape(self.title)}</title><desc id="d">{escape(self.about)}</desc>'
        with open(f"docs/images/{file}.svg", "w") as out:
            out.write(f'{head}{defs}<rect width="{w}" height="{h}" rx="28" fill="{NEEL}"/>{"".join(self.out)}</svg>\n')


def wrap(words, size, most):
    def fit(limit):
        rows = [""]
        for word in words.split():
            longer = f"{rows[-1]} {word}".strip()
            if FACES["text"].lay(longer)[1] * size / 2000 > limit:
                rows.append(word)
            else:
                rows[-1] = longer
        return rows

    best = fit(most)
    for limit in range(most, 0, -8):
        if len(fit(limit)) > len(best):
            break
        best = fit(limit)
    return best


def tier(p, y, h, fill="url(#metal)", shade="#0b3a43"):
    p.add(f'<path d="M40 {y + 8}q0-8 8-8h784q8 0 8 8v{h - 38}q0 30-30 30H70q-30 0-30-30z" fill="{fill}"/>')
    p.add(f'<path d="M40 {y + h - 38}q0 30 30 30h740q30 0 30-30v8q0 30-30 30H70q-30 0-30-30z" fill="{shade}" opacity=".18"/>')
    p.add(f'<path d="M48 {y + 2}h784" stroke="#fff" stroke-width="3" opacity=".75"/>')


def architecture():
    p = Picture(1240, 1690, "How Twiggy works", "The contest's tests, AI apps and people pass one front gate. They enter through the commerce API at /api/v1, the MCP server at /mcp or the Genie chat. All three use the same eight MCP tools. Below them, rules in code check diet, allergens, limits and the confirmation id, and only they can save an order. The menu is in memory and orders are in Postgres. AI models from Google, with Groq as backup, stand outside: they pick dishes, hear and speak, but cannot place an order.")
    paneer, dal, dosa, idli, jamun, rice, logo, person, plug, check = art("...['Paneer Butter Masala','Dal Makhani','Masala Dosa','Idli Sambar','Gulab Jamun','Lemon Rice'].map(name=>h(a.Katori,{name})),h(a.Mark,{}),h(a.PersonIcon,{}),h(a.PlugIcon,{}),h(a.ClockIcon,{})")
    p.put(logo, 40, 34, 84, PALE)
    p.text(140, 88, "How Twiggy works", 62, "title", HALDI, most=720)
    p.text(142, 126, "Every order goes down through the same tiers, whoever sends it", 21, "text", PALE, most=700)

    sources = ((40, check, "Contest tests", ["POST /api/eval/token", "gives a token for a profile,", "then POST /mcp or /api/v1"]), (313, plug, "AI apps", ["Claude, ChatGPT, Codex, Cursor", "log in with OAuth 2.1 and", "PKCE, then POST /mcp"]), (586, person, "People", ["GET /menu and GET /genie,", "by typing or voice, with a", "login tied to one browser"]))
    for x, icon, name, rows in sources:
        p.rect(x, 152, 254, 136, PLATE, 16)
        p.put(icon, x + 16, 166, 28)
        p.text(x + 52, 188, name, 22, "head", most=196)
        for i, row in enumerate(rows):
            p.text(x + 18, 218 + i * 24, row, 16.5, "code" if row.startswith("POST /api/eval") else "text", most=226)

    p.add('<g transform="translate(0 26)">')
    p.line("M205 420V366q0-56 56-56h358q56 0 56 56v54", "#8f9fa3", 20)
    p.line("M205 420V366q0-56 56-56h358q56 0 56 56v54", "#dfe7e9", 8)
    for x, y in ((167, 122), (440, 92), (713, 122)):
        p.line(f"M{x} 270v{y}", HALDI, 5)
    p.add('<path d="M50 494c0-70 150-116 390-116s390 46 390 116z" fill="url(#metal)"/><path d="M150 440c70-34 170-46 250-47" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" opacity=".8"/>')
    for x, y in ((167, 404), (440, 374), (713, 404)):
        p.down(x, y)
    p.text(440, 440, "Front gate", 34, "title", anchor="middle")
    p.text(440, 472, "Who is it? Is it allowed? Does it ask too often?", 19.5, "strong", SOFT, "middle", 560)
    p.rect(40, 488, 800, 16, "url(#metal)", 8)
    p.add("</g>")

    tier(p, 536, 402)
    p.text(64, 576, "Three doors", 27, "title")
    p.text(816, 574, "each one checks a token or a session", 18, "text", SOFT, "end", 420)
    for x, w in ((64, 250), (326, 218), (556, 260)):
        p.rect(x, 592, w, 322, PLATE, 14)
    p.text(80, 622, "Commerce API", 21, "head", most=180)
    p.text(80, 645, "/api/v1", 17, "code", SOFT)
    rest = (("GET", "/restaurants"), ("GET", "/restaurants/:id/menu"), ("GET", "/cart"), ("POST", "/cart"), ("POST", "/orders/preview"), ("POST", "/orders"), ("GET", "/orders/:id"), ("POST", "/orders/:id/cancel"))
    for i, (method, path) in enumerate(rest):
        p.call(80, 677 + i * 27, method, path, 226)
    p.text(80, 899, "Described in /openapi.json", 15.5, "text", SOFT, most=226)
    p.text(342, 622, "MCP server", 21, "head", most=186)
    p.text(342, 645, "Streamable HTTP", 17, "text", SOFT)
    p.call(342, 677, "POST", "/mcp", 190)
    p.lines(342, 702, ["tools/list, tools/call", "One bearer token each", "Typed input and output"], 23, size=16.5, fill=SOFT, most=192)
    p.text(342, 787, "Login for real apps", 17, "strong", most=192)
    for i, (method, path) in enumerate((("POST", "/oauth/register"), ("GET", "/oauth/authorize"), ("POST", "/oauth/token"), ("POST", "/oauth/revoke"))):
        p.call(342, 816 + i * 27, method, path, 192)
    p.text(572, 622, "Genie, the chat", 21, "head", most=236)
    p.text(572, 645, "The website’s own calls", 17, "text", SOFT)
    genie = (("POST", "/api/chat", "answers, streamed over SSE"), ("POST", "/api/voice", "speech to text"), ("POST", "/api/speak", "text to speech"), ("GET", "/api/orders/live", "tracking, pushed over SSE"), ("POST", "/api/chats", "one more chat, or incognito"))
    for i, (method, path, what) in enumerate(genie):
        p.call(572, 677 + i * 48, method, path, 230)
        p.text(626, 698 + i * 48, what, 15.5, "text", SOFT, most=188)

    for x in (189, 435, 686):
        p.down(x, 942)
    tier(p, 946, 296)
    p.text(64, 990, "The same tools for everyone", 27, "title", most=560)
    p.rect(64, 1008, 190, 210, PLATE, 14)
    p.text(80, 1036, "Account pages", 19, "head", most=162)
    p.lines(80, 1062, ["/api/auth/*, /api/me", "/api/orders", "/api/invoice/:id", "/api/approve"], 23, size=16, style="code", most=162)
    p.lines(80, 1164, ["They skip the tools,", "never the rules"], 22, size=16.5, fill=SOFT, most=162)
    rows = (("search_restaurants", "get_menu", "add_to_cart", "view_cart"), ("preview_order", "place_order", "track_order", "cancel_order"))
    for r, names in enumerate(rows):
        widths = [FACES["code"].lay(n)[1] * 17 / 2000 + 22 for n in names]
        gap, x, y = (816 - 270 - sum(widths)) / 3, 270, 1008 + r * 50
        for i, (name, w) in enumerate(zip(names, widths)):
            asks = name in ("preview_order", "place_order")
            p.chip(x, y, name, 17, HALDI if asks else INK, INK if asks else PALE, h=36)
            if i < 3:
                p.line(f"M{x + w + 4:.0f} {y + 18}h{gap - 8:.0f}", INK, 2.5, 'stroke-dasharray="1 6"' if r == 0 or i != 0 else "")
            x += w + gap
    p.line("M320 1096v14q0 8 8 8h14", INK, 2.5)
    p.rect(346, 1103, 470, 32, PLATE, 8)
    p.text(357, 1125, "The confirmation id: one person, one cart, one use, 10 minutes", 16.3, "strong", most=452)
    p.text(270, 1168, "With an account also:", 16.5, "text", SOFT)
    p.text(270, 1193, "get_profile, update_profile, past_orders, get_invoices", 16.5, "code", SOFT, most=546)
    p.text(270, 1218, "Genie and the REST API call these tools inside the app", 16.5, "text", SOFT, most=546)

    for x in (159, 543):
        p.down(x, 1246)
    tier(p, 1250, 226, HALDI, "#7a5200")
    p.text(64, 1298, "The rules, in code", 27, "title")
    p.text(816, 1296, "The only part that can save an order. No AI in here", 18, "strong", "#3a2a00", "end", 450)
    rules = (("Diet and allergens", "never added, never ordered"), ("Budget and limits", "checked again at every step"), ("Above ₹2,000", "needs a second yes"), ("Confirmation id", "must be valid and unused"), ("Closed kitchens", "cannot take an order"), ("Hidden instructions", "cut out of the menu text"))
    for i, (name, what) in enumerate(rules):
        x, y = 64 + (i % 3) * 254, 1316 + (i // 3) * 68
        p.rect(x, y, 244, 60, PLATE, 12)
        p.text(x + 14, y + 26, name, 18.5, "head", most=218)
        p.text(x + 14, y + 47, what, 16, "text", SOFT, most=218)

    for x in (195, 595):
        p.down(x, 1480)
    tier(p, 1484, 118)
    p.text(64, 1526, "The menu, in memory", 20, "head", most=280)
    p.lines(64, 1551, ["120 kitchens and 3,000 dishes,", "with the ids of the contest"], 22, size=17, fill=SOFT, most=280)
    p.text(360, 1526, "Postgres", 20, "head")
    p.lines(360, 1551, ["users, tokens, carts, confirmations, orders,", "order_events, conversations and 14 more tables"], 22, size=17, fill=SOFT, most=456)
    p.rect(28, 1608, 824, 46, "url(#metal)", 14)
    p.text(440, 1638, "One Next.js app on Vercel, with Postgres on Neon", 19, "strong", INK, "middle", 760)
    for x in (22, 836):
        p.rect(x, 526, 22, 74, HALDI, 9)
        p.add(f'<circle cx="{x + 11}" cy="584" r="4" fill="#6d4c05"/>')

    p.text(890, 186, "Outside help", 30, "title", PALE)
    p.lines(890, 214, ["These bowls stand next to the tiffin,", "never inside it"], 23, size=18, fill=MIST, most=330)
    p.line("M820 700h32q14 0 14-14V318q0-14 14-14h8M866 594h22M852 700q14 0 14 14V814q0 14 14 14h8", HALDI, 4)
    bowls = (
        (paneer, 262, "Thinks", "Gets menu rows, picks a dish", THINKS, "Gemini API, streamGenerateContent"),
        (dosa, 552, "Hears", "English, Hindi and Hinglish", HEARS, "Gemini API, generateContent"),
        (dal, 786, "Speaks", "Indian English, en-in-csagent-1", SPEAKS, "Gemini API, streamGenerateContent"),
    )
    for svg, y, name, job, models, call in bowls:
        p.bowl(svg, 890, y, 84)
        p.text(990, y + 36, name, 27, "title", HALDI)
        p.text(990, y + 62, job, 16.5, "text", PALE, most=226)
        p.models(890, y + 118, models)
        p.text(890, y + 118 + len(models) * 28, call, 15.5, "text", MIST, most=320)
    p.rect(890, 1026, 318, 238, DEEP, 18)
    p.text(912, 1064, "What the AI cannot do", 23, "head", CORAL, most=280)
    for i, what in enumerate(("Place or cancel an order", "See a confirmation id", "Loosen a limit you typed", "Open the database", "Write a sentence you read")):
        y = 1098 + i * 34
        p.line(f"M914 {y - 12}l12 12m0-12l-12 12", CORAL, 3.5)
        p.text(940, y, what, 18.5, "text", PALE, most=256)
    p.text(890, 1306, "Without any AI", 23, "head", HALDI)
    p.lines(890, 1334, ["code alone still passes all 40", "sample intents of the brief"], 23, size=18, fill=PALE, most=320)
    small = ((idli, "Google login", "confirms who you are", "oauth2.googleapis.com/token"), (rice, "Photon", "finds the area on the map", "photon.komoot.io/reverse"), (jamun, "Vercel cron", "clears old data every night", "GET /api/cron/sweep"))
    for i, (svg, name, what, call) in enumerate(small):
        y = 1394 + i * 90
        p.bowl(svg, 890, y, 66)
        p.text(972, y + 20, name, 20, "head", PALE)
        p.text(972, y + 43, what, 16.5, "text", PALE, most=240)
        p.text(972, y + 64, call, 15.5, "code", MIST, most=240)
    p.save("architecture")


def ai():
    p = Picture(1240, 1302, "What stands around the AI model", "Before the model, code cleans the message, blocks attacks, repairs spelling, stores the limits, answers simple messages itself, searches first and packs the context. The model runs in a sandbox of five tools with a strict prompt. After the model, code accepts only known dish ids, needs proof for quantities, writes every sentence, checks the rules again and reads the yes. If a model is slow or down the next one answers.")
    centre, *five = art("...['Paneer Butter Masala','Lemon Rice','Idli Sambar','Dal Makhani','Gulab Jamun','Masala Dosa'].map(name=>h(a.Katori,{name}))")
    p.text(40, 84, "What stands around the AI", 52, "title", HALDI, most=1000)
    p.text(42, 120, "The model is one small part. Code prepares its work and checks its answer", 21, "text", PALE, most=900)
    before = (("Clean", "Hidden characters go, emails and mobile numbers are masked"), ("Block", "Known jailbreak tricks never reach a model"), ("Repair", "Code repairs bad spelling, so “chiken biryni undr 300” works"), ("Store the limits", "Budget, time, diet and allergens go on the cart"), ("Skip the AI", "“make it two” or a full dish name is answered by code"), ("Search first", "Results go into the first call, which saves a round trip"), ("Pack the context", "Last 6 turns, cart, dishes shown, older requests cut short"))
    after = (("Known ids only", "A dish counts only if a tool returned it in this chat"), ("Numbers need proof", "A quantity must come from your own words"), ("No free text", "It picks from fixed lists. Code writes every sentence"), ("Rules again", "Diet, allergens and limits, at the cart and at the bill"), ("The yes", "Code reads it. The confirmation id stays on the server"), ("Three strikes", "After 3 off-topic messages, only food reaches the model"), ("Trace", "Prompt version, model, tokens and time. Never your words"))
    for x, head, cards in ((40, "Before it, code", before), (840, "After it, code", after)):
        p.text(x, 178, head, 26, "title", PALE)
        for i, (name, what) in enumerate(cards):
            y = 196 + i * 98
            p.rect(x, y, 360, 90, PLATE, 14)
            p.text(x + 18, y + 29, name, 20, "head", most=320)
            rows = wrap(what, 17, 326)
            p.lines(x + 18, y + 53, rows, 22, size=17, fill=SOFT, most=326)
            assert len(rows) < 3, what
    p.line("M404 350h34m-12-12l12 12-12 12M802 350h34m-12-12l12 12-12 12", HALDI, 5)

    p.add('<circle cx="620" cy="356" r="172" fill="#97a6aa"/><circle cx="620" cy="352" r="170" fill="url(#metal)"/><circle cx="620" cy="352" r="150" fill="none" stroke="#fff" stroke-width="3" opacity=".7"/>')
    for svg, (x, y) in zip(five, ((620, 236), (730, 316), (688, 446), (552, 446), (510, 316))):
        p.put(svg, x - 34, y - 34, 68)
    p.put(centre, 554, 286, 132)
    p.text(620, 562, "A sandbox of five tools", 23, "title", HALDI, "middle", 370)
    for y, names in ((578, ("search_restaurants", "get_menu")), (614, ("add_to_cart", "track_order", "reply"))):
        widths = [FACES["code"].lay(n)[1] * 16 / 2000 + 22 for n in names]
        x = 620 - (sum(widths) + 8 * (len(names) - 1)) / 2
        for name, w in zip(names, widths):
            p.chip(x, y, name, 16, DEEP, PALE)
            x += w + 8
    p.models(446, 670, THINKS)
    p.rect(430, 806, 380, 68, HALDI, 14)
    p.text(448, 832, "A strict prompt with 19 rules", 19, "head", most=344)
    p.text(448, 858, "6 steps, 45 seconds, 400 tokens an answer", 17, "strong", "#3a2a00", most=344)

    panels = (("If a model is slow or down", ("After 1.2 s the next one is asked too, and the first answer wins", "A busy or refused model rests for a while", "The next model gets the same conversation", "No model left: plain search, and orders still work")), ("Speech to text", ("Code first checks that the recording holds speech", "Word for word, never translated or corrected", "After 3 s it is asked again, and the first answer wins", "Refused if it is not about food, or longer than anyone can speak")), ("Text to speech", ("Fixed sentences are recorded once and cost nothing", "The rest is streamed in an Indian English voice", "Only Genie’s last answer can be read aloud", "Without a model, the browser reads it")))
    for i, (head, rows) in enumerate(panels):
        x = 40 + i * 393
        p.rect(x, 900, 374, 268, DEEP, 18)
        p.text(x + 20, 938, head, 22, "head", HALDI, most=334)
        y = 972
        for row in rows:
            p.add(f'<circle cx="{x + 26}" cy="{y - 6}" r="4.5" fill="{HALDI}"/>')
            parts = wrap(row, 17.5, 306)
            p.lines(x + 42, y, parts, 22, size=17.5, fill=PALE, most=310)
            y += 22 * len(parts) + 12
    p.rect(40, 1188, 1160, 74, HALDI, 18)
    p.text(64, 1221, "Measured, not promised", 23, "title", most=420)
    p.text(64, 1247, "40 of 40 sample intents, 19 of 19 harder conversations, no broken rule, $0.0006 a task", 18, "strong", "#3a2a00", most=1100)
    p.save("ai")


def order():
    p = Picture(1240, 890, "One order, start to finish", "You ask for food. Code reads your limits and saves them. The AI picks a dish id. Code adds it, checks every rule again and shows a bill with a confirmation id. You say yes. Code uses up the id and saves the order once. The order then moves from PLACED to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED, and every change is pushed to the chat.")
    logo, paneer, biryani = art("h(a.Mark,{}),h(a.Katori,{name:'Kadai Paneer'}),h(a.Katori,{name:'Chicken Biryani'})")
    p.text(40, 84, "One order, start to finish", 52, "title", HALDI)
    p.line("M230 240H1202q20 0 20 20V367q0 20-20 20H38q-20 0-20 20V514q0 20 20 20H1010", "#5f949d", 8)
    steps = (
        (40, 128, "You ask", None, ["“Spicy dinner under ₹300,", "no peanuts”"], "Typed or spoken, in English, Hindi or Hinglish"),
        (433, 128, "Code reads the limits", None, ["up to ₹300", "no peanut", "spicy"], "Saved on the cart. No later step can loosen them"),
        (826, 128, "The AI picks a dish", "search_restaurants", [], "It sees only dishes that fit, and answers with an id"),
        (40, 422, "Code makes the bill", "add_to_cart, preview_order", [], "Checks every rule again and gets a confirmation id"),
        (433, 422, "You say yes", None, ["“yes”"], "Code reads it, only while that bill is on screen"),
        (826, 422, "Code places it, once", "place_order", [], "20 calls at once with one id still make one order"),
    )
    for i, (x, y, name, tool, said, why) in enumerate(steps):
        yours = name.startswith("You")
        p.rect(x, y, 374, 224, HALDI if yours else PLATE, 22)
        p.add(f'<circle cx="{x + 38}" cy="{y + 40}" r="20" fill="{INK}"/>')
        p.text(x + 38, y + 47.5, str(i + 1), 23, "title", HALDI, "middle")
        p.text(x + 70, y + 48.5, name, 24, "title", most=292)
        if yours:
            tall = 34 + 26 * len(said)
            p.rect(x + 22, y + 74, 330 if len(said) > 1 else 104, tall - 8, PLATE, 16)
            p.lines(x + 38, y + 105, said, 27, size=22, style="strong", most=300)
        elif said:
            at = x + 22
            for word in said:
                at += p.chip(at, y + 84, word, 19, DHANIYA, "#fff", 13, 38, "strong") + 8
        else:
            at = x + 22
            for word in tool.split(", "):
                at += p.chip(at, y + 84, word, 18, INK, PALE, 12, 38) + 8
        if i == 2:
            p.put(paneer, x + 270, y + 66, 84)
        rows = wrap(why, 19, 326)
        p.lines(x + 24, y + 176, rows, 25, size=19, fill="#3a2a00" if yours else SOFT, most=330)

    p.line("M96 760H1144", "#2f6b75", 14)
    p.line("M96 760H620", HALDI, 14)
    for i, (name, what) in enumerate((("PLACED", "you can cancel"), ("ACCEPTED", "you can still cancel"), ("PREPARING", "too late to cancel"), ("OUT_FOR_DELIVERY", "travel from the distance"), ("DELIVERED", "the chat tells you"))):
        x = 96 + i * 262
        if i != 2:
            p.add(f'<circle cx="{x}" cy="760" r="15" fill="{HALDI if i < 2 else NEEL}" stroke="{HALDI if i < 2 else "#5f949d"}" stroke-width="5"/>')
        anchor, at = ("start", 40) if i == 0 else ("end", 1200) if i == 4 else ("middle", x)
        p.text(at, 814, name, 19, "head", PALE, anchor, 240)
        p.text(at, 839, what, 17.5, "text", MIST, anchor, 230)
    p.add(f'<circle cx="620" cy="752" r="40" fill="{PLATE}"/>')
    p.put(logo, 594, 725, 52)
    p.text(40, 702, "Then the simulator delivers it, and every change is pushed to the chat over SSE", 22, "strong", PALE, most=1100)
    p.save("order")


architecture()
ai()
order()
if TOO_WIDE:
    raise SystemExit("\n".join(TOO_WIDE))
