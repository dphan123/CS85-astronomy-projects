# Sky Pointer app, step 1: build the data files the phone app loads.
#
# What this script does:
#   1. Stars: every star brighter than visual magnitude 9 (about the binocular limit), from SIMBAD.
#      SIMBAD gives each star's visual (V) magnitude, its B - V colour, and its parallax (distance),
#      which for most stars was measured by ESA's Gaia satellite.
#   2. Star names: common names such as "Vega" or "Polaris", also from SIMBAD.
#   3. Deep-sky objects: the 110 Messier objects (galaxies, nebulae, star clusters), with distances.
#   4. Constellations: the lines that join each constellation's stars, and where to put its name.
#   5. Writes small JSON files to docs/catalog/, where the app (docs/index.html) reads them.
#
# Planets, the Moon and the Sun are not stored here: they move, so the app calculates them live.
#
# Data sources (cite these in the app):
#   SIMBAD (Wenger et al. 2000), CDS, Strasbourg. The main CDS site has been partly offline since a
#     cybersecurity incident in November 2026, so we use its official mirror at the CfA (Harvard).
#   Distances in SIMBAD come mostly from Gaia DR3 (Gaia Collaboration, Vallenari et al. 2023).
#   Constellation lines and label positions: d3-celestial by Olaf Frohn (BSD 3-clause licence).
#
# Run from the repo folder:   python3 prototypes/sky_build_data.py
import io
import json
import os

import numpy as np
import pandas as pd
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "sky")            # raw downloads (git-ignored)
OUT = os.path.join(ROOT, "docs", "catalog")          # files the app loads (committed)
os.makedirs(CACHE, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

MAG_LIMIT = 9.0
# SIMBAD's query service. The usual address is https://simbad.cds.unistra.fr/simbad/sim-tap/sync;
# switch back to it once CDS has recovered.
SIMBAD_TAP = "https://simbad.cfa.harvard.edu/simbad/sim-tap/sync"
D3C = "https://cdn.jsdelivr.net/npm/d3-celestial@0.7.35"    # version-pinned constellation data


def simbad(adql, name):
    """Run one SIMBAD query (ADQL is SQL for astronomy), cached as data/sky/<name>.csv."""
    path = os.path.join(CACHE, name + ".csv")
    if not os.path.exists(path):
        r = requests.post(SIMBAD_TAP, timeout=900, data={
            "REQUEST": "doQuery", "LANG": "ADQL", "FORMAT": "csv", "MAXREC": 2_000_000, "QUERY": adql})
        r.raise_for_status()
        open(path, "w").write(r.text)
    return pd.read_csv(path, keep_default_na=False, na_values=[""])


def download(url, name):
    """Download a file once into data/sky/."""
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        r = requests.get(url, timeout=120)
        r.raise_for_status()
        open(path, "wb").write(r.content)
    return path


tidy = lambda col: col.fillna("").astype(str).str.split().str.join(" ")   # "HD   8745" -> "HD 8745"

# ---------------------------------------------------------------- 1. stars
stars = simbad(f"""
    SELECT b.main_id, b.ra, b.dec, b.otype, b.plx_value AS plx, v.flux AS vmag, bb.flux AS bmag
    FROM basic AS b
    JOIN flux AS v ON v.oidref = b.oid AND v.filter = 'V'
    LEFT JOIN flux AS bb ON bb.oidref = b.oid AND bb.filter = 'B'
    WHERE v.flux < {MAG_LIMIT}""", "stars_v9")
stars["main_id"] = tidy(stars["main_id"])

# Keep stars only. Galaxies, nebulae and clusters come from the Messier list instead.
NOT_STARS = {"G", "GiG", "GiC", "GiP", "GrG", "ClG", "BiC", "AGN", "Sy1", "Sy2", "SyG", "QSO", "LIN", "SBG",
             "EmG", "rG", "H2G", "LSB", "OpC", "Cl*", "GlC", "As*", "PN", "HII", "RNe", "Neb", "DNe", "MoC",
             "SNR", "ISM", "bub", "EmO", "Cld", "Pl", "Pl?", "C?*", "Gl?", "MGr", "SCG", "PaG"}
stars = stars[~stars["otype"].isin(NOT_STARS)]
# SIMBAD lists some double stars twice: once as the pair ("* alf Cen") and once per star ("* alf Cen A",
# "* alf Cen B"). When both stars are listed separately, drop the pair so the same light is not drawn twice.
# (When only a faint companion is listed, like Sirius B, the pair entry is the main star: keep it.)
ids = set(stars["main_id"])
is_pair = stars["main_id"].apply(lambda m: (m + " A") in ids and (m + " B") in ids)
dropped_pairs = set(stars.loc[is_pair, "main_id"])
stars = stars[~is_pair].copy()
print(f"{len(stars):,} stars brighter than V = {MAG_LIMIT} "
      f"({stars['plx'].notna().sum():,} with a distance, {is_pair.sum()} double-star entries merged)")

# ---------------------------------------------------------------- 2. star names
names = simbad(f"""
    SELECT b.main_id, i.id AS name
    FROM ident AS i
    JOIN basic AS b ON i.oidref = b.oid
    JOIN flux AS v ON v.oidref = b.oid AND v.filter = 'V'
    WHERE i.id LIKE 'NAME %' AND v.flux < {MAG_LIMIT}""", "names_v9")
names["main_id"] = tidy(names["main_id"])
names["name"] = tidy(names["name"]).str.replace("NAME ", "", regex=False)
# One name per star: SIMBAD's main name if it is a common name, otherwise the shortest ("Sirius", not "Dog Star").
names["is_main"] = names["main_id"] == "NAME " + names["name"]
names["length"] = names["name"].str.len()
names = names.sort_values(["is_main", "length"], ascending=[False, True]).drop_duplicates("main_id")
stars = stars.merge(names[["main_id", "name"]], on="main_id", how="left")
stars["name"] = stars["name"].fillna("")
# A name that belonged to a dropped pair ("Rigil Kentaurus" on "* alf Cen") moves to its brighter star, "A".
pair_names = names[names["main_id"].isin(dropped_pairs)].set_index("main_id")["name"]
for pair, name in pair_names.items():
    star_a = (stars["main_id"] == pair + " A") & (stars["name"] == "")
    stars.loc[star_a, "name"] = name
print(f"{(stars['name'] != '').sum():,} stars have a common name")

# ---------------------------------------------------------------- 3. Messier objects
messier = simbad("""
    SELECT i.id AS messier, b.oid, b.main_id, b.otype, b.ra, b.dec, b.galdim_majaxis AS size_arcmin,
           v.flux AS vmag, bb.flux AS bmag
    FROM ident AS i
    JOIN basic AS b ON i.oidref = b.oid
    LEFT JOIN flux AS v ON v.oidref = b.oid AND v.filter = 'V'
    LEFT JOIN flux AS bb ON bb.oidref = b.oid AND bb.filter = 'B'
    WHERE i.id LIKE 'M %'""", "messier")
messier["messier"] = tidy(messier["messier"])
messier = messier[messier["messier"].str.fullmatch(r"M \d+")].drop_duplicates("messier")
messier["number"] = messier["messier"].str[2:].astype(int)
mnames = simbad("""
    SELECT i2.oidref AS oid, i2.id AS name FROM ident AS i
    JOIN ident AS i2 ON i2.oidref = i.oidref
    WHERE i.id LIKE 'M %' AND i2.id LIKE 'NAME %'""", "messier_names")
mnames["name"] = tidy(mnames["name"]).str.replace("NAME ", "", regex=False)
# Skip abbreviations ("Ori Nebula"), all-capital catalogue entries ("CRAB NEB") and names ending in "*"
# (those name a galaxy's central black hole). Then prefer names that say what the object is
# ("Whirlpool Galaxy"), and among those the shortest ("Orion Nebula" rather than "Great Orion Nebula").
usable = (~mnames["name"].str.endswith("*") & (mnames["name"] != mnames["name"].str.upper())
          & ~mnames["name"].str.match(r"^[A-Z][a-z]{2} "))
mnames = mnames[usable].assign(typed=mnames["name"].str.contains("Galaxy|Nebula|Cluster"),
                               length=mnames["name"].str.len())
mnames = mnames.sort_values(["typed", "length"], ascending=[False, True]).drop_duplicates("oid")
messier = messier.merge(mnames[["oid", "name"]], on="oid", how="left")
# Distances: SIMBAD keeps every published measurement; we take the median, converted to light-years.
dists = simbad("""
    SELECT d.oidref AS oid, d.dist, d.unit FROM mesDistance AS d
    JOIN ident AS i ON i.oidref = d.oidref WHERE i.id LIKE 'M %'""", "messier_distances")
to_pc = {"pc": 1, "kpc": 1e3, "Mpc": 1e6}
dists["pc"] = dists["dist"] * dists["unit"].str.strip().map(to_pc)
messier = messier.merge(dists.groupby("oid")["pc"].median().rename("dist_pc"), on="oid", how="left")
# Many galaxies and nebulae have no V magnitude in SIMBAD; the B magnitude is close enough to sort by.
messier["mag"] = messier["vmag"].fillna(messier["bmag"])
KINDS = {"G": "Galaxy", "GiG": "Galaxy", "GiP": "Galaxy", "Sy2": "Galaxy", "AGN": "Galaxy", "SBG": "Galaxy",
         "LIN": "Galaxy", "Sy1": "Galaxy", "EmG": "Galaxy", "GiC": "Galaxy", "BiC": "Galaxy", "rG": "Galaxy",
         "GlC": "Globular cluster", "OpC": "Open cluster", "Cl*": "Star cluster", "As*": "Star group",
         "PN": "Planetary nebula", "HII": "Nebula", "RNe": "Nebula", "Neb": "Nebula", "SNR": "Supernova remnant",
         "**": "Double star", "*": "Star"}
messier["kind"] = messier["otype"].map(KINDS).fillna("Other")
messier = messier.sort_values("number")
print(f"{len(messier)} Messier objects ({messier['dist_pc'].notna().sum()} with a distance, "
      f"{messier['mag'].notna().sum()} with a magnitude)")

# ---------------------------------------------------------------- 4. constellations
lines = json.load(open(download(f"{D3C}/data/constellations.lines.json", "constellations.lines.json")))
labels = json.load(open(download(f"{D3C}/data/constellations.json", "constellations.json")))
download(f"{D3C}/LICENSE", "d3-celestial-LICENSE.txt")
label_by_id = {f["id"]: f for f in labels["features"]}
constellations = []
for f in lines["features"]:
    lab = label_by_id[f["id"]]
    ra_dec = lambda p: [round(p[0] % 360, 3), round(p[1], 3)]       # d3-celestial stores RA as -180..180
    constellations.append({
        "abbr": f["id"], "name": lab["properties"]["name"],                 # official name, e.g. "Ursa Major"
        "en": lab["properties"]["en"].replace("\u2005", " "),               # English meaning, e.g. "Great Bear"
        "label": ra_dec(lab["geometry"]["coordinates"]),
        "lines": [[ra_dec(p) for p in seg] for seg in f["geometry"]["coordinates"]],
    })
# Fix a few English meanings in d3-celestial: Ursa Major/Minor are the Great/Little Bear (the Dippers are only
# patterns inside them), Serpens comes in two halves (the head, Caput, is the western one), and two were untranslated.
FIX_EN = {"Ursa Major": "Great Bear", "Ursa Minor": "Little Bear", "Hydrus": "Water Snake", "Mensa": "Table Mountain"}
for c in constellations:
    c["en"] = FIX_EN.get(c["name"], c["en"])
    if c["name"].startswith("Serpens"):
        ras = [p[0] for seg in c["lines"] for p in seg]               # right ascension of its stars, degrees
        head = sum(ras) / len(ras) < 255
        c["name"], c["en"] = ("Serpens Caput", "Serpent's Head") if head else ("Serpens Cauda", "Serpent's Tail")
print(f"{len(constellations)} constellations")

# ---------------------------------------------------------------- 5. write the app's data files
def col(series, nd):
    """A column as a plain list, rounded, with missing values as null."""
    return [None if pd.isna(v) else round(float(v), nd) for v in series]


stars = stars.sort_values("vmag")      # brightest first, so the app can stop early at a magnitude limit
star_file = {
    "about": "Stars brighter than V = 9 from SIMBAD (Wenger et al. 2000), CDS, via the CfA mirror. "
             "Distances (parallax, milliarcseconds) mostly from Gaia DR3.",
    "count": int(len(stars)),
    "ra": col(stars["ra"], 4), "dec": col(stars["dec"], 4),     # sky position, degrees
    "v": col(stars["vmag"], 2),                                 # visual magnitude: smaller = brighter
    "bv": col(stars["bmag"] - stars["vmag"], 2),                # B - V colour: small = blue, large = red
    "plx": col(stars["plx"], 2),                                # parallax: distance in parsecs = 1000 / plx
    "id": stars["main_id"].tolist(), "type": stars["otype"].tolist(), "name": stars["name"].tolist(),
}
deep_file = {
    "about": "The 110 Messier objects, from SIMBAD (positions, magnitudes, sizes; distances = median of published values).",
    "objects": [{
        "m": int(r.number), "name": r.name if isinstance(r.name, str) else "", "id": tidy(pd.Series([r.main_id]))[0],
        "kind": r.kind, "ra": round(r.ra, 4), "dec": round(r.dec, 4),
        "mag": None if pd.isna(r.mag) else round(float(r.mag), 1),
        "size_arcmin": None if pd.isna(r.size_arcmin) else round(float(r.size_arcmin), 1),
        "dist_ly": None if pd.isna(r.dist_pc) else round(float(r.dist_pc) * 3.2616),
    } for r in messier.itertuples()],
}
const_file = {"about": "Constellation lines and label positions from d3-celestial by Olaf Frohn (BSD 3-clause licence).",
              "constellations": constellations}
for fname, payload in [("stars.json", star_file), ("deep_sky.json", deep_file), ("constellations.json", const_file)]:
    path = os.path.join(OUT, fname)
    with open(path, "w") as f:
        json.dump(payload, f, separators=(",", ":"), ensure_ascii=False)
    print(f"Wrote {path} ({os.path.getsize(path) / 1e6:.2f} MB)")
# d3-celestial's licence asks that its copyright notice travels with the data.
open(os.path.join(OUT, "LICENSE-d3-celestial.txt"), "w").write(open(os.path.join(CACHE, "d3-celestial-LICENSE.txt")).read())
