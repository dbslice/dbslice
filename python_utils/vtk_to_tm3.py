# Convert VTK multiblock surface data to dbslice TM3 snapshots.
#
# vtm_to_tm3 writes one scalar field per surface. normalise preserves its
# original range separately from the unit-interval samples.

import base64
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np


def read_vtp_vtu(fname, prop):
    """Read one surface with uncompressed, appended Base64 arrays and UInt64 headers."""
    file_type = fname[-3:]

    tree = ET.parse(fname)
    root = tree.getroot()

    # Offsets count encoded characters after the leading underscore.
    encoded = root.find("./AppendedData").text.strip()[1:]
    data_arrays = []
    for element in root.iter("DataArray"):
        attributes = element.attrib
        data_arrays.append({
            "name": attributes["Name"],
            "type": attributes["type"],
            "offset": int(attributes["offset"]),
        })

    # Skip the byte count at the start of each decoded block. TM3 uses 32-bit values.
    header_bytes = 8
    for index, array in enumerate(data_arrays):
        start = array["offset"]
        end = len(encoded)
        if index + 1 < len(data_arrays):
            end = data_arrays[index + 1]["offset"]
        block = base64.b64decode(encoded[start:end])

        if array["type"] == "Float64":
            samples = np.frombuffer(block, dtype=np.float64, offset=header_bytes)
            array["data"] = np.float32(samples)
        elif array["type"] == "Int64":
            indices = np.frombuffer(block, dtype=np.int64, offset=header_bytes)
            array["data"] = np.int32(indices)

    if file_type == "vtp":
        polys = root.find("./PolyData/Piece/Polys")
    elif file_type == "vtu":
        polys = root.find("./UnstructuredGrid/Piece/Cells")

    # Several sections can have arrays with these names. Match the cell section by offset.
    for element in polys.iter("DataArray"):
        attributes = element.attrib
        if attributes["Name"] == "connectivity":
            connectivity_start = int(attributes["offset"])
        elif attributes["Name"] == "offsets":
            offsets_start = int(attributes["offset"])

    offsets = [a for a in data_arrays if a["offset"] == offsets_start][0]["data"]
    connectivity = [a for a in data_arrays if a["offset"] == connectivity_start][0]["data"]

    # Triangles, quads and pentagons form a fan about the first vertex.
    # Other cell sizes are skipped. Keep the original winding of each face.
    indices = []
    start = 0
    for end in offsets:
        face_size = end - start
        if face_size in (3, 4, 5):
            for corner in range(1, face_size - 1):
                indices.append(connectivity[start])
                indices.append(connectivity[start + corner])
                indices.append(connectivity[start + corner + 1])
        start = end

    indices = np.asarray(indices, dtype=np.int32)
    if indices.size == 0:
        return 0, 0, np.array([]), np.array([]), np.array([])

    vertices = [a for a in data_arrays if a["name"] == "Points"][0]["data"]
    values = [a for a in data_arrays if a["name"] == prop][0]["data"]
    nverts = np.int32(np.size(vertices) / 3)
    ntris = np.int32(np.size(indices) / 3)

    return nverts, ntris, vertices, indices, values


def centre_vertices(vertices):
    """Measure the radius about the mean vertex position.

    The interleaved XYZ coordinates and axis bounds stay in the original frame.
    """
    x = vertices[0::3]
    y = vertices[1::3]
    z = vertices[2::3]

    mean_x = np.mean(x)
    mean_y = np.mean(y)
    mean_z = np.mean(z)
    distance_squared = (x - mean_x) ** 2 + (y - mean_y) ** 2 + (z - mean_z) ** 2
    radius = np.sqrt(np.max(distance_squared))

    x_range = np.float32([np.min(x), np.max(x)])
    y_range = np.float32([np.min(y), np.max(y)])
    z_range = np.float32([np.min(z), np.max(z)])

    # Preserve the converter's in-place writes, including rejection of read-only buffers.
    vertices[0::3] = x
    vertices[1::3] = y
    vertices[2::3] = z
    return vertices, np.float32(radius), x_range, y_range, z_range


def normalise(values):
    vmin = np.min(values)
    vmax = np.max(values)
    limits = np.float32([vmin, vmax])
    if not np.isfinite(limits).all():
        raise ValueError("Cannot normalise a field with non-finite limits")

    # A constant field has no span. Zero represents its sole value at the lower limit.
    if vmin == vmax:
        return np.zeros_like(values), limits
    samples = (values - vmin) / (vmax - vmin)
    return samples, limits


def read_vtm(fname):
    """List the referenced pieces in order, skipping empty dataset entries."""
    tree = ET.parse(fname)
    root = tree.getroot()

    file_names = []
    for data_set in root.iter("DataSet"):
        if "file" in data_set.attrib:
            file_names.append(data_set.attrib["file"])
    return file_names


def read_surface(surface, step):
    """Combine the non-empty pieces of one surface in their declared order."""
    vertex_blocks = []
    index_blocks = []
    value_blocks = []
    vertex_offset = 0

    for source in surface["files"]:
        directory = Path(source["path"])
        if step is None:
            name = source["fname"]
        else:
            suffix = format(step, source["fname_fmt"])
            name = f"{source['fname_root']}{suffix}.vtm"
            print(name)

        prop = source["props"][0]
        for piece in read_vtm(directory / name):
            path = str(directory / piece)
            nverts, ntris, vertices, indices, values = read_vtp_vtu(path, prop)
            if not ntris:
                continue
            if values.size != nverts:
                raise ValueError(f"{path} needs one {prop} sample per vertex")

            if vertex_offset:
                indices += vertex_offset
            vertex_blocks.append(vertices)
            index_blocks.append(indices)
            value_blocks.append(values)
            vertex_offset += int(nverts)

    if not vertex_blocks:
        raise ValueError(f"Surface {surface['name']} has no triangles at step {step}")

    if len(vertex_blocks) == 1:
        return vertex_blocks[0], index_blocks[0], value_blocks[0]
    vertices = np.concatenate(vertex_blocks)
    indices = np.concatenate(index_blocks)
    values = np.concatenate(value_blocks)
    return vertices, indices, values


def vtm_to_tm3(config):
    """Write all surfaces of each timestep, with geometry reuse relative to step zero."""
    steps = config["steps"]
    if steps is None:
        steps = [None]
    surfaces = config["surfaces"]
    initial_geometry = {}

    with open(config["output_file"], "wb") as output:
        output.write(np.array([len(steps), len(surfaces)], dtype="<i4").tobytes())

        for step_index, step in enumerate(steps):
            for surface_index, surface in enumerate(surfaces):
                files = surface["files"]
                vertices, indices, values = read_surface(surface, step)
                vertices, radius, x_range, y_range, z_range = centre_vertices(vertices)
                samples, value_range = normalise(values)
                if not surface.get("store_value_range", True):
                    value_range = np.float32([0.0, 1.0])

                # Zero triangles tells the reader to use this surface's initial mesh.
                # A moving piece or a change in connectivity needs a full geometry block.
                reuse = False
                fixed = all(source.get("fixed_vertices", False) for source in files)
                if fixed and len(steps) > 1:
                    if step_index == 0:
                        initial_geometry[surface_index] = (vertices, indices)
                    else:
                        first_vertices, first_indices = initial_geometry[surface_index]
                        reuse = (
                            np.array_equal(vertices, first_vertices)
                            and np.array_equal(indices, first_indices)
                        )

                nverts = vertices.size // 3
                ntris = 0 if reuse else indices.size // 3
                bounds = [radius, *x_range, *y_range, *z_range]
                output.write(np.array(surface["name"], dtype="S96").tobytes())
                output.write(np.array([nverts, ntris, 1], dtype="<i4").tobytes())
                output.write(np.array(bounds, dtype="<f4").tobytes())
                if not reuse:
                    output.write(np.asarray(vertices, dtype="<f4").tobytes())
                    output.write(np.asarray(indices, dtype="<i4").tobytes())

                prop = files[0]["props"][0]
                output.write(np.array(prop, dtype="S96").tobytes())
                output.write(np.asarray(value_range, dtype="<f4").tobytes())
                output.write(np.asarray(samples, dtype="<f4").tobytes())

