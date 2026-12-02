"""Compare PPTX content after an Office round trip, ignoring ZIP serialization."""
import collections
import hashlib
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET


def inventory(path):
    with zipfile.ZipFile(path) as archive:
        slides = sorted((n for n in archive.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                        key=lambda n: int(re.search(r"slide(\d+)", n)[1]))
        pages = []
        for name in slides:
            root = ET.fromstring(archive.read(name))
            pages.append({"text": [e.text or "" for e in root.iter() if e.tag.endswith("}t")],
                          "pictures": sum(e.tag.endswith("}pic") for e in root.iter()),
                          "timing": sum(e.tag.endswith("}timing") for e in root.iter())})
        return {"pages": pages, "mediaHashes": sorted(hashlib.sha256(archive.read(n)).hexdigest()
                for n in archive.namelist() if n.startswith("ppt/media/"))}


source, saved, marker = sys.argv[1:]
before, after = inventory(source), inventory(saved)
assert len(after["pages"]) == len(before["pages"]), "Slide count changed"
assert before["mediaHashes"] == after["mediaHashes"], "Embedded image bytes changed or disappeared"
for index, (old, new) in enumerate(zip(before["pages"], after["pages"])):
    expected = collections.Counter(old["text"])
    if index == 0 and marker:
        expected[marker] += 1
    assert collections.Counter(new["text"]) == expected, f"Slide {index + 1} text changed unexpectedly"
    assert old["pictures"] == new["pictures"], f"Slide {index + 1} picture count changed"
    assert old["timing"] == new["timing"], f"Slide {index + 1} animation tree disappeared"
print(json.dumps({"slides": len(after["pages"]), "embeddedMedia": len(after["mediaHashes"]),
                  "originalTextPreserved": True, "mediaBytesPreserved": True,
                  "pictureCountsPreserved": True, "animationTreesPresent": True,
                  "markerCount": sum(p["text"].count(marker) for p in after["pages"]) if marker else 0}))
