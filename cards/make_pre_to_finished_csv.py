#!/usr/bin/env python3
import csv
import json
import os
import re
import sys
import unicodedata
from pathlib import Path
from urllib.request import urlopen, Request
from urllib.error import URLError, HTTPError

# ==============================
# Config (relative to repo root)
# ==============================
REPO_ROOT = Path.cwd()

# Inputs
PRE_DIR = REPO_ROOT / "cards" / "Pre"  # named images (e.g., "LeBron James - R.jpg")
FIN_DIR = REPO_ROOT / "public" / "assets" / "img" / "Base" / "Finished" / "JPEG"  # finished "card_001.jpg" etc

# Output
OUTPUT_CSV = REPO_ROOT / "cards" / "pre_to_finished_cards.csv"

# Optional proxy for roster enrichment
PROXY_BASE = os.environ.get("PROXY_BASE", "https://proxy.eocyber.net")

# Allowed image extensions
IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

# Aliases + helpers
ALIAS_ABBR = {
    "PHO": "PHX",
    "NO":  "NOP",
    "NY":  "NYK",
    "GS":  "GSW",
}

# Fallback full team names by abbr (only used if proxy doesn’t provide)
FULLNAME_FROM_ABBR = {
    "ATL": "Atlanta Hawks",
    "BOS": "Boston Celtics",
    "BKN": "Brooklyn Nets",
    "CHA": "Charlotte Hornets",
    "CHI": "Chicago Bulls",
    "CLE": "Cleveland Cavaliers",
    "DAL": "Dallas Mavericks",
    "DEN": "Denver Nuggets",
    "DET": "Detroit Pistons",
    "GSW": "Golden State Warriors",
    "HOU": "Houston Rockets",
    "IND": "Indiana Pacers",
    "LAC": "Los Angeles Clippers",
    "LAL": "Los Angeles Lakers",
    "MEM": "Memphis Grizzlies",
    "MIA": "Miami Heat",
    "MIL": "Milwaukee Bucks",
    "MIN": "Minnesota Timberwolves",
    "NOP": "New Orleans Pelicans",
    "NYK": "New York Knicks",
    "OKC": "Oklahoma City Thunder",
    "ORL": "Orlando Magic",
    "PHI": "Philadelphia 76ers",
    "PHX": "Phoenix Suns",
    "POR": "Portland Trail Blazers",
    "SAC": "Sacramento Kings",
    "SA": "San Antonio Spurs",
    "TOR": "Toronto Raptors",
    "UTA": "Utah Jazz",
    "WAS": "Washington Wizards",
}

# Nickname mapping to improve matching
NICKNAME_TO_FORMAL = {
    "cam": ["cameron"],
    "mike": ["michael"],
    "tony": ["anthony"],
    "ant": ["anthony", "anton"],
    "aj": ["anthony jr", "aj"],
    "tj": ["tj"],
    "cj": ["cj"],
    "pj": ["pj"],
    "rj": ["rj"],
    "nick": ["nicholas"],
    "kris": ["kristopher","christopher"],
    "chris": ["christopher"],
    "brad": ["bradley"],
    "rick": ["richard"],
    "rob": ["robert","robbie","bob"],
    "bob": ["robert"],
    "al": ["alan","allan","albert","al"],
    "tre": ["trevon","trey","tre"],
    "pat": ["patrick"],
    "steve": ["steven","stephen"],
    "steph": ["stephen"],
    "jon": ["jonathan"],
    "john": ["johnathan","john"],
    "zac": ["zach","zachary"],
    "zach": ["zachary"],
    "ben": ["benjamin","ben"],
    "josh": ["joshua"],
    "sam": ["samuel"],
    # examples of tricky ones:
    "bronny": ["lebron jr", "lebron james jr", "lebron james jr."],
}

# ==============================
# Utilities
# ==============================
def strip_diacritics(s: str) -> str:
    if not isinstance(s, str):
        s = str(s or "")
    nfkd = unicodedata.normalize("NFKD", s)
    return "".join(c for c in nfkd if not unicodedata.combining(c))

def norm(s: str) -> str:
    """Normalize for matching: strip diacritics, lowercase, remove non-alphanumerics."""
    s = strip_diacritics(s)
    return re.sub(r'[^a-z0-9]+', '', s.lower())

def clean_display_name(stem: str):
    """
    From filename stem (no extension):
    - strip trailing ' - R' -> rookie flag
    - keep punctuation (periods removed? If you want that, uncomment next line)
    """
    s = stem.strip()
    is_rookie = False
    if re.search(r"\s-\sR$", s, flags=re.IGNORECASE):
        s = re.sub(r"\s-\sR$", "", s, flags=re.IGNORECASE).strip()
        is_rookie = True
    # If you also want to drop dots in display, uncomment:
    # s = s.replace('.', '')
    s = re.sub(r"\s+", " ", s).strip()
    return s, is_rookie

def tokenize_name(s: str):
    s = strip_diacritics(s).replace('.', ' ')
    s = re.sub(r"[’']", "", s)
    tokens = [t for t in re.split(r"\s+", s.strip()) if t]
    return tokens

def nickname_variants(first: str):
    out = set()
    f = strip_diacritics(first).lower()
    out.add(f)
    if f in NICKNAME_TO_FORMAL:
        for formal in NICKNAME_TO_FORMAL[f]:
            out.add(formal.lower())
    # reverse mapping (if we passed formal, include common nickname key)
    for nick, formals in NICKNAME_TO_FORMAL.items():
        if f in [strip_diacritics(x).lower() for x in formals]:
            out.add(nick)
    return out

def natural_key(p: Path):
    """Sort helper for finished files (card_2 < card_10)."""
    s = p.name.lower()
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s)]

def web_path(p: Path) -> str:
    """
    Convert absolute path under /public to a URL path beginning with /assets/...
    """
    parts = list(p.parts)
    if "public" in parts:
        idx = parts.index("public")
        return "/" + "/".join(parts[idx + 1 :])
    # Fallback
    s = p.as_posix()
    if "/public/" in s:
        return "/" + s.split("/public/")[-1]
    return "/" + s  # last resort

# ==============================
# Proxy roster enrichment
# ==============================
def fetch_json(url: str):
    try:
        req = Request(url, headers={"User-Agent": "cards-script/1.0"})
        with urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as e:
        print(f"[warn] HTTP {e.code} for {url}", file=sys.stderr)
    except URLError as e:
        print(f"[warn] URL error {e.reason} for {url}", file=sys.stderr)
    except Exception as e:
        print(f"[warn] fetch_json failed: {e}", file=sys.stderr)
    return None

def load_roster_index():
    """
    Expect proxy /players to return an array with fields like:
      FirstName, LastName, PreferredName?, Team, TeamName?
    """
    if not PROXY_BASE:
        return []
    url = f"{PROXY_BASE}/players"
    data = fetch_json(url)
    if not isinstance(data, list):
        print("[warn] Proxy roster index failed; proceeding without team enrichment", file=sys.stderr)
        return []
    return data

def build_name_to_team_map(roster_index):
    """
    Build:
      - name_to_team_abbr: norm("first last") -> "LAL"
      - abbr_to_full: "LAL" -> "Los Angeles Lakers"
    Includes preferred and nickname/initial variants.
    """
    name_to_team = {}
    abbr_to_full = {}

    for p in roster_index:
        first = (p.get("FirstName") or p.get("first_name") or "").strip()
        last  = (p.get("LastName")  or p.get("last_name")  or "").strip()
        pref  = (p.get("PreferredName") or p.get("preferred_name") or "").strip()
        abbr  = (p.get("Team") or p.get("team") or "").strip().upper()
        full  = (p.get("TeamName") or p.get("TeamFullName") or p.get("FullTeamName") or "").strip()

        if abbr and full and abbr not in abbr_to_full:
            abbr_to_full[abbr] = full

        if not first or not last or not abbr:
            continue

        # normalize aliases
        abbr = ALIAS_ABBR.get(abbr, abbr)

        # full name
        name_to_team[norm(f"{first} {last}")] = abbr

        # preferred + last
        if pref:
            name_to_team[norm(f"{pref} {last}")] = abbr

        # first initial + last
        name_to_team[norm(f"{first[:1]} {last}")] = abbr

        # nickname/formal variants
        for v in nickname_variants(first):
            name_to_team[norm(f"{v} {last}")] = abbr

    return name_to_team, abbr_to_full

def guess_team_for_name(display_name, name_to_team):
    """
    Try multiple keys to find team abbr for a display name.
    """
    key_full = norm(display_name)
    abbr = name_to_team.get(key_full, "")

    if not abbr:
        tokens = tokenize_name(display_name)
        if len(tokens) >= 2:
            first, last = tokens[0], tokens[-1]
            # nickname variants
            for v in nickname_variants(first):
                k = norm(f"{v} {last}")
                abbr = name_to_team.get(k, "")
                if abbr:
                    break
            # first initial + last
            if not abbr:
                k = norm(f"{first[:1]} {last}")
                abbr = name_to_team.get(k, "")

    if not abbr:
        # very loose: match last-name suffix & same first initial across index
        tokens = tokenize_name(display_name)
        if len(tokens) >= 2:
            first, last = tokens[0], tokens[-1]
            target_last = norm(last)
            fi = strip_diacritics(first[:1]).lower()
            for k, v in name_to_team.items():
                if k.endswith(target_last) and k[:1] == fi:
                    abbr = v
                    break

    if abbr:
        abbr = ALIAS_ABBR.get(abbr, abbr)
    return abbr

# ==============================
# Main
# ==============================
def main():
    print(f"[info] Repo root:     {REPO_ROOT}")
    print(f"[info] Pre folder:    {PRE_DIR}")
    print(f"[info] Finished dir:  {FIN_DIR}")
    print(f"[info] Output CSV:    {OUTPUT_CSV}")
    print(f"[info] Proxy base:    {PROXY_BASE}")

    if not PRE_DIR.exists():
        print(f"[error] Not found: {PRE_DIR}")
        sys.exit(1)
    if not FIN_DIR.exists():
        print(f"[error] Not found: {FIN_DIR}")
        sys.exit(1)

    # Load roster enrichment (optional)
    roster_index = load_roster_index()
    name_to_team, abbr_to_full = build_name_to_team_map(roster_index)
    print(f"[info] Loaded {len(roster_index)} players from proxy roster index")
    print(f"[info] Built {len(name_to_team)} name keys for team matching")

    # Collect & sort inputs
    pre_files = sorted(
        [p for p in PRE_DIR.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS],
        key=lambda p: p.stem.lower(),
    )
    fin_files = sorted(
        [p for p in FIN_DIR.iterdir() if p.is_file() and p.suffix.lower() in IMG_EXTS],
        key=natural_key,
    )

    print(f"[info] Found {len(pre_files)} Pre images (named)")
    print(f"[info] Found {len(fin_files)} Finished images (numbered)")

    n = min(len(pre_files), len(fin_files))
    if n == 0:
        print("[error] No images to pair. Check your folders.")
        sys.exit(1)
    if len(pre_files) != len(fin_files):
        print(f"[warn] Counts differ: pairing first {n} by sorted order (Pre={len(pre_files)}, Finished={len(fin_files)})")

    rows = []
    unmatched_names = []

    for i in range(n):
        pre = pre_files[i]
        fin = fin_files[i]

        display_name, is_rookie = clean_display_name(pre.stem)
        team_abbr = guess_team_for_name(display_name, name_to_team)
        team_full = abbr_to_full.get(team_abbr) or FULLNAME_FROM_ABBR.get(team_abbr, "")

        if not team_full and team_abbr:
            # last-chance fallback to abbr itself
            team_full = team_abbr

        if not team_full:
            unmatched_names.append(display_name)

        rows.append({
            "name": display_name,                        # no " - R"
            "is_rookie": "true" if is_rookie else "false",
            "team": team_full,                           # FULL NAME if known
            "card_file": web_path(fin),                  # web path to finished card
            "source_pre": str(pre.relative_to(REPO_ROOT)),
            "finished_file": str(fin.relative_to(REPO_ROOT)),
        })

    OUTPUT_CSV.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_CSV.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(
            f,
            fieldnames=["name", "is_rookie", "team", "card_file", "source_pre", "finished_file"],
        )
        w.writeheader()
        w.writerows(rows)

    print(f"[done] Wrote {len(rows)} rows -> {OUTPUT_CSV}")
    if unmatched_names:
        print(f"[note] {len(unmatched_names)} names didn’t map to a team (showing up to 20):")
        for nm in unmatched_names[:20]:
            print("  -", nm)
        print("      Tip: adjust filename (e.g., use common nickname) or extend NICKNAME_TO_FORMAL.")

if __name__ == "__main__":
    main()
