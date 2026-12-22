# Build tiny VTK inputs for testing the Python converter against the JavaScript viewer.
#
# write_piece uses the converter's uncompressed, appended VTK XML format.
# make_examples writes steady and transient TM3 files in a disposable test directory.

import base64
from pathlib import Path
import struct
import sys
import xml.etree.ElementTree as ET

from python_utils.vtk_to_tm3 import vtm_to_tm3


def write_piece(path, x, samples, empty=False):
    root = ET.Element("VTKFile", type="PolyData", byte_order="LittleEndian", header_type="UInt64")
    mesh = ET.SubElement(root, "PolyData")
    piece = ET.SubElement(mesh, "Piece", NumberOfPoints="3", NumberOfPolys="0" if empty else "1")
    blocks = []

    def append(parent, name, kind, values, components=1):
        # Offsets count base64 characters. Each block starts with its byte count.
        offset = sum(len(block) for block in blocks)
        code = "d" if kind == "Float64" else "q"
        data = struct.pack(f"<{len(values)}{code}", *values)
        block = struct.pack("<Q", len(data)) + data
        blocks.append(base64.b64encode(block).decode("ascii"))
        ET.SubElement(
            parent, "DataArray", Name=name, type=kind, format="appended",
            offset=str(offset), NumberOfComponents=str(components),
        )

    append(ET.SubElement(piece, "PointData"), "p", "Float64", samples)
    vertices = [x, -1, 0, x, 1, 0, x, 1, 2]
    append(ET.SubElement(piece, "Points"), "Points", "Float64", vertices, components=3)
    polys = ET.SubElement(piece, "Polys")
    append(polys, "connectivity", "Int64", [] if empty else [0, 1, 2])
    append(polys, "offsets", "Int64", [] if empty else [3])
    ET.SubElement(root, "AppendedData", encoding="base64").text = "_" + "".join(blocks)
    ET.ElementTree(root).write(path)


def make_examples(directory):
    steps = [2, 7]
    for index, step in enumerate(steps):
        fields = {
            "left": (2, [10, 20, 30] if index == 0 else [12, 12, 12]),
            "right": (4, [40, 40, 40] if index == 0 else [70, 40, 30]),
            "moving": (6 + index, [0, 1, 2]),
        }
        for name, (x, values) in fields.items():
            stem = f"{name}{step:02d}"
            write_piece(directory / f"{stem}.vtp", x, values)
            root = ET.Element("VTKFile", type="vtkMultiBlockDataSet")
            blocks = ET.SubElement(root, "vtkMultiBlockDataSet")
            if name == "moving":
                write_piece(directory / "empty.vtp", x, values, empty=True)
                ET.SubElement(blocks, "DataSet", file="empty.vtp")
            ET.SubElement(blocks, "DataSet", file=f"{stem}.vtp")
            ET.ElementTree(root).write(directory / f"{stem}.vtm")

    def source(name, fixed=True):
        return {
            "path": str(directory),
            "fname_root": name,
            "fname_fmt": "02d",
            "props": ["p"],
            "fixed_vertices": fixed,
        }

    vtm_to_tm3({
        "output_file": directory / "fixed.tm3",
        "steps": steps,
        "surfaces": [
            {"name": "left", "files": [source("left")]},
            {"name": "right", "files": [source("right")]},
        ],
    })
    vtm_to_tm3({
        "output_file": directory / "mixed.tm3",
        "steps": steps,
        "surfaces": [
            {"name": "combined", "files": [source("moving", fixed=False), source("left")]},
            {"name": "changed", "files": [source("moving")]},
            {"name": "unfixed", "files": [source("left", fixed=False), source("right")]},
        ],
    })
    steady = {"path": str(directory), "fname": "left02.vtm", "props": ["p"]}
    vtm_to_tm3({
        "output_file": directory / "steady.tm3",
        "steps": None,
        "surfaces": [{"name": "unit", "files": [steady], "store_value_range": False}],
    })


if __name__ == "__main__":
    make_examples(Path(sys.argv[1]))
