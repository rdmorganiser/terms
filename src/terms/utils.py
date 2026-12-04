import asyncio
import os
import shutil
import xml.etree.ElementTree as et
from collections import defaultdict
from importlib.resources import files
from pathlib import Path

import httpx
from jinja2 import Environment, FileSystemLoader, PackageLoader, select_autoescape

from .config import assets, module_map, ns_dc


def gather_elements(catalog_path: Path) -> list:
    elements_with_sources = []
    urls = {}
    for file_path in sorted(catalog_path.rglob("*")):
        if file_path.suffix == '.xml':
            tree = et.parse(file_path)
            root_node = tree.getroot()

            for element_node in root_node:
                uri = element_node.attrib.get(f"{ns_dc}uri")
                element = {
                    'uri': uri,
                    'type': element_node.tag,
                    'module': module_map[element_node.tag],
                }

                for child_node in element_node:
                    if child_node.tag.startswith(ns_dc):
                        key = child_node.tag[len(ns_dc):]
                    elif 'lang' in child_node.attrib:
                        key = f"{child_node.tag}_{child_node.attrib['lang']}"
                    else:
                        key = child_node.tag

                    if len(child_node) > 0:
                        element[key] = [
                            {
                                'uri': grand_child_node.attrib.get(f"{ns_dc}uri")
                            }
                            for grand_child_node in child_node
                        ]
                    elif child_node.attrib.get(f"{ns_dc}uri"):
                        element[key] = {
                            'uri': child_node.attrib.get(f"{ns_dc}uri")
                        }
                    else:
                        element[key] = child_node.text

                if uri not in urls:
                    urls[uri] = element['url'] = f"{element['module']}/{element.get('uri_path', element.get('path', ''))}"
                    elements_with_sources.append((element, file_path))

    # Resolve references after collecting all element URLs.
    for element, source_path in elements_with_sources:
        for key, value in element.items():
            if isinstance(value, dict):
                references = (value,)
            elif isinstance(value, list):
                references = value
            else:
                continue

            for reference in references:
                uri = reference['uri']
                try:
                    reference['url'] = urls[uri]
                except KeyError as exc:
                    exc.add_note(
                        f"Failed to resolve catalog reference {uri!r} in field {key!r} "
                        f"of {element['type']} {element['uri']!r} in {source_path.absolute()}"
                    )
                    raise

    return sorted((element for element, _ in elements_with_sources), key=lambda x: x["uri"])


def compute_catalog_memberships(elements, catalogs):
    elements_by_uri = {element['uri']: element for element in elements}
    memberships = defaultdict(list)

    for catalog in catalogs:
        catalog_uri = catalog['uri']
        pending = [catalog_uri]
        visited = set()

        while pending:
            uri = pending.pop()
            if uri in visited or uri not in elements_by_uri:
                continue

            visited.add(uri)
            memberships[uri].append(catalog_uri)
            element = elements_by_uri[uri]
            for key in ('sections', 'pages', 'questionsets', 'questions'):
                pending.extend(reference['uri'] for reference in element.get(key) or ())

    return memberships


def get_template(template_name: str):
    templates_path = os.getenv('TEMPLATE_PATH')
    if templates_path is None:
        env = Environment(loader=PackageLoader("terms", "templates"), autoescape=select_autoescape())
    else:
        env = Environment(loader=FileSystemLoader(templates_path))

    return env.get_template(template_name)


def copy_static(static_path: Path):
    shutil.copytree(files('terms') / 'static', static_path, dirs_exist_ok=True)


async def download_assets(assets_path: Path) -> None:
    async with httpx.AsyncClient() as client:
        await asyncio.gather(
            *[
                download_asset(client, asset_name, asset_url, assets_path)
                for asset_name, asset_url in assets
            ]
        )


async def download_asset(client: httpx.AsyncClient, asset_name: str, asset_url: str, assets_path: Path) -> None:
    response = await client.get(asset_url)
    response.raise_for_status()

    asset_path = assets_path / asset_name
    asset_path.parent.mkdir(exist_ok=True, parents=True)
    asset_path.write_bytes(response.content)
