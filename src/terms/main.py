import asyncio
import json
import os
import shutil
from collections import defaultdict
from http.server import HTTPServer, SimpleHTTPRequestHandler

import typer
from dotenv import load_dotenv

from .config import base_url, catalog_path, public_path
from .utils import compute_catalog_memberships, copy_static, download_assets, gather_elements, get_template

load_dotenv('.env')

app = typer.Typer()

@app.command()
def build():
    output_path = public_path.absolute()
    typer.echo(f'Building site in {output_path}')
    index()
    elements()
    element()
    static()
    assets()
    typer.secho(f'Build complete in {output_path}', fg=typer.colors.GREEN)


@app.command()
def index():
    typer.echo('Generating site index')
    template = get_template('index.html')

    elements = gather_elements(catalog_path)

    html = template.render(base_url=base_url, elements=elements)
    html_path = public_path / 'index.html'
    json_path = html_path.with_suffix('.json')
    html_path.parent.mkdir(exist_ok=True, parents=True)
    html_path.write_text(html)
    json_path.write_text(json.dumps(elements, indent=2))
    typer.secho(
        f'Wrote {html_path.absolute()} and {json_path.absolute()} (catalog entries: {len(elements)})',
        fg=typer.colors.GREEN,
    )


@app.command()
def elements():
    typer.echo('Generating module indexes')
    module_elements = defaultdict(list)
    for element in gather_elements(catalog_path):
        module_elements[element['module']].append(element)

    for module, elements in module_elements.items():
        template = get_template('elements.html')

        catalogs = [element for element in elements if element['type'] == 'catalog']
        html = template.render(
            base_url=base_url,
            module=module,
            elements=elements,
            catalogs=catalogs,
            catalog_memberships=compute_catalog_memberships(elements, catalogs) if catalogs else {},
        )
        html_path = public_path / module
        html_path.mkdir(exist_ok=True, parents=True)
        html_path.joinpath('index.html').write_text(html)
        html_path.joinpath('index.json').write_text(json.dumps(elements, indent=2))

    typer.secho(
        f'Finished generating module indexes in {public_path.absolute()} (total: {len(module_elements)})',
        fg=typer.colors.GREEN,
    )


@app.command()
def element():
    typer.echo('Generating element pages')
    elements = gather_elements(catalog_path)
    questions_by_attribute = defaultdict(list)

    for item in elements:
        attribute = item.get('attribute')
        if item['type'] == 'question' and isinstance(attribute, dict):
            questions_by_attribute[attribute['uri']].append(item)

    for element in elements:
        template = get_template('element.html')

        html = template.render(
            base_url=base_url,
            element=element,
            linked_questions=questions_by_attribute.get(element['uri'], ()),
        )
        html_path = public_path / element['module'] / element.get('uri_path', element.get('path', ''))
        html_path.mkdir(exist_ok=True, parents=True)
        html_path.joinpath('index.html').write_text(html)
        html_path.with_suffix('.json').write_text(json.dumps(element, indent=2))

    typer.secho(
        f'Finished generating element pages in {public_path.absolute()} (total: {len(elements)})',
        fg=typer.colors.GREEN,
    )


@app.command()
def static():
    static_path = public_path / 'static'
    destination = static_path.absolute()
    typer.echo(f'Copying static files to {destination}')
    copy_static(static_path)
    typer.secho(f'Copied static files to {destination}', fg=typer.colors.GREEN)


@app.command()
def assets():
    assets_path = public_path / 'static' / 'assets'
    destination = assets_path.absolute()
    typer.echo(f'Downloading assets to {destination}')
    asyncio.run(download_assets(assets_path))
    typer.secho(f'Downloaded assets to {destination}', fg=typer.colors.GREEN)


@app.command()
def clean():
    output_path = public_path.absolute()
    typer.echo(f'Removing {output_path}')
    shutil.rmtree(public_path)
    typer.secho(f'Removed {output_path}', fg=typer.colors.GREEN)


@app.command()
def serve():
    os.chdir(public_path)

    server = HTTPServer(('127.0.0.1', 4000), SimpleHTTPRequestHandler)
    host, port = server.server_address
    typer.echo(f'Serving at http://{host}:{port}/')
    server.serve_forever()
