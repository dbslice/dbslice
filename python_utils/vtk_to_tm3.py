# Convert VTK multiblock surface data to dbslice TM3 snapshots.
#
# vtm_to_tm3 writes one scalar field per surface. normalise preserves its
# original range separately from the unit-interval samples.

import base64
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np


def read_vtp_vtu(fname, prop):

    file_type = fname[-3::]

    tree = ET.parse(fname)
    root = tree.getroot()

    appended_data_string = root.find("./AppendedData").text.strip()[1:]

    data_arrays=[]
    for data_array in root.iter('DataArray'):
        d = data_array.attrib
        data_array_now = {'name':d['Name'], 'type':d['type'], 'offset':int(d['offset'])}
        data_arrays.append(data_array_now)

    for indx, data_array in enumerate(data_arrays):
        offset_now = data_array['offset']
        type_now = data_array['type']

        if ( indx == len(data_arrays)-1 ):
            offset_nxt = len(appended_data_string)
        else:    
            offset_nxt = data_arrays[indx+1]['offset']

        buffer = base64.b64decode(appended_data_string[offset_now:offset_nxt])

        if ( type_now == 'Float64' ):
            data = np.frombuffer( buffer, dtype=np.float64, offset=8)
            data_array['data'] = np.float32(data)

        if ( type_now == 'Int64' ):
            data = np.frombuffer( buffer, dtype=np.int64, offset=8)
            data_array['data'] = np.int32(data)

    if ( file_type == "vtp"):
        polys = root.find("./PolyData/Piece/Polys")

    if ( file_type == "vtu"):
        polys = root.find("./UnstructuredGrid/Piece/Cells")

    for data_array in polys.iter('DataArray'):
        d = data_array.attrib
        if (d['Name'] == "connectivity"):
            polys_connectivity_offset = int(d['offset'])
        if (d['Name'] == "offsets"):
            polys_offsets_offset = int(d['offset'])

    indices = []
    offsets = [ d for d in data_arrays if d['offset'] == polys_offsets_offset][0]['data']
    connectivity = [ d for d in data_arrays if d['offset'] == polys_connectivity_offset][0]['data']
    offset_last = 0
    for offset_now in offsets:
        nverts_now = offset_now - offset_last
        if (nverts_now == 3):
            # triangle
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+1])
            indices.append(connectivity[offset_last+2])
        if (nverts_now == 4):
            # quad - split into 2 triangles
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+1])
            indices.append(connectivity[offset_last+2])
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+2])
            indices.append(connectivity[offset_last+3])
        if (nverts_now == 5):
            # pent - split into 3 triangles
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+1])
            indices.append(connectivity[offset_last+2])
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+2])
            indices.append(connectivity[offset_last+3])
            indices.append(connectivity[offset_last])
            indices.append(connectivity[offset_last+3])
            indices.append(connectivity[offset_last+4])
        offset_last = offset_now

    indices = np.asarray(indices, dtype=np.int32)

    if ( np.size(indices) == 0 ):
        return 0, 0, np.array([]), np.array([]), np.array([])
    vertices = [ d for d in data_arrays if d['name'] == 'Points'][0]['data']
    values = [ d for d in data_arrays if d['name'] == prop][0]['data']

    nverts = np.int32(np.size(vertices)/3)
    ntris = np.int32(np.size(indices)/3)

    return nverts, ntris, vertices, indices, values

def centre_vertices(vertices):

    xvert = vertices[0::3] 
    yvert = vertices[1::3] 
    zvert = vertices[2::3] 

    xmid = np.mean(xvert)
    ymid = np.mean(yvert)
    zmid = np.mean(zvert)

    #xvert -= xmid
    #yvert -= ymid
    #zvert -= zmid

    rmax = np.sqrt(np.max((xvert-xmid)**2 + (yvert-ymid)**2 + (zvert-zmid)**2))

    xmin = np.min(xvert) 
    xmax = np.max(xvert)
    ymin = np.min(yvert) 
    ymax = np.max(yvert)
    zmin = np.min(zvert) 
    zmax = np.max(zvert)
  

    vertices[0::3] = xvert
    vertices[1::3] = yvert
    vertices[2::3] = zvert

    return vertices, np.float32(rmax), np.float32([xmin,xmax]), np.float32([ymin,ymax]), np.float32([zmin,zmax])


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

    tree = ET.parse(fname)
    root = tree.getroot()

    file_names = []
    for data_set in root.iter('DataSet'):
        d = data_set.attrib
        try:
            file_names.append(d['file'])
        except:
            pass
      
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

