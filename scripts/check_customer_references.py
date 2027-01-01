#!/usr/bin/env python3
"""Check A on exact Web archive bytes. Only the product owner may accept passages."""
import argparse
import hashlib
from html import unescape
from html.parser import HTMLParser
import ipaddress
import io
import json
from pathlib import Path
import posixpath
import re
import socket
import secrets
import tarfile
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlsplit, urlunsplit, unquote

RECORD = re.compile(r'(?<![A-Za-z0-9])(?:wi|asg|att|art|dr|s)_[0-9a-f]{8}(?:-[0-9a-f-]{27,})?\b')
URL = re.compile(r'''(?:https?|wss?)://(?:<[^>\s]+>|[^\s<>`"'\\])+''')
STRING = re.compile(r'''(["'`])((?:\\.|(?!\1)[^\\])*?)\1''', re.S)
ASSET = re.compile(r'\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|webmanifest|html)(?:[?#].*)?$', re.I)
SIGNIN = re.compile(r'/(?:login|signin|sign-in|sign_in)(?:[/?#]|$)', re.I)
NAMESPACES = {'http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml',
              'http://www.w3.org/1998/Math/MathML', 'http://www.w3.org/1999/xlink'}

IPV4 = re.compile(r'(?<![\w.])(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?::[0-9]+)?(?![\w.])')
IPV6 = re.compile(r'(?<![\w:])(?:[0-9a-fA-F]{0,4}:){2,}[0-9a-fA-F:.]*(?:%[A-Za-z0-9_.-]+)?(?![\w:])')
TAILNET = re.compile(r'(?<![\w.-])(?:[a-zA-Z0-9_-]+\.)+ts\.net\b(?::[0-9]+)?')
EXAMPLE_RANGES = tuple(ipaddress.ip_network(value) for value in
                       ('192.0.2.0/24', '198.51.100.0/24', '203.0.113.0/24'))


def api_fragments(text):
    """Literal routes passed to the API call, including static template prefixes."""
    refs = set()
    for match in re.finditer(r"\bcall\(\s*this\.api\s*,\s*([\"'`])([^\n]*?)\1", text):
        value = decoded(match[2])
        prefix = value.split('${', 1)[0].rstrip('/')
        if prefix.startswith('/'):
            refs.add(prefix)
    return refs


def bare_private_references(text):
    placeholders = [m.span() for m in re.finditer(r'<[\w.:%-]+>|\$\{[^}]*\}|\{[\w.-]+\}', text)]
    url_spans = [m.span() for m in URL.finditer(text)]
    for pattern in (IPV4, IPV6, TAILNET):
        for match in pattern.finditer(text):
            if any(start <= match.start() and match.end() <= end for start, end in placeholders + url_spans):
                continue
            value = match[0]
            if pattern is IPV4:
                try:
                    address = ipaddress.ip_address(value.split(':')[0])
                except ValueError:
                    continue
                if address.is_global or any(address in net for net in EXAMPLE_RANGES):
                    continue
            if pattern is IPV6:
                try:
                    address = ipaddress.ip_address(value.split('%', 1)[0])
                except ValueError:
                    continue
                if not (address in ipaddress.ip_network('fc00::/7') or address.is_link_local or address.is_loopback):
                    continue
            yield value


def digest(data):
    return hashlib.sha256(data).hexdigest()


def placeholder(value):
    return bool(re.search(r'<[^>]*>|\$[\w{]|\{[^}]*\}|\.\.\.', value))


def entire_host_placeholder(host):
    return bool(re.fullmatch(r'<[^>]+>|\$\{[^}]+\}|\{[^}]+\}|\$[A-Za-z_][\w]*', host))


def template_prefix(url):
    parsed = urlsplit(url)
    match = re.search(r'<[^>]*>|\$[\w{]|\{[^}]*\}|\.\.\.', parsed.path)
    path = parsed.path or '/'
    if match:
        before = path[:match.start()]
        path = before[:before.rfind('/') + 1] or '/'
    return urlunsplit((parsed.scheme, parsed.netloc, path, '', ''))


def decoded(value):
    # JS/JSON literal escapes relevant to references, without interpreting regexes.
    value = re.sub(r'\\u([0-9a-fA-F]{4})', lambda m: chr(int(m[1], 16)), value)
    value = re.sub(r'\\x([0-9a-fA-F]{2})', lambda m: chr(int(m[1], 16)), value)
    return value.replace('\\t', '\t').replace('\\r', '\r').replace('\\/', '/').replace('\\"', '"').replace("\\'", "'").replace('\\n', '\n')


class HTMLReferences(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if value and key in ('src', 'href', 'poster', 'action', 'data'):
                self.refs.append(value)
            if value and key == 'srcset':
                self.refs.extend(part.strip().split()[0] for part in value.split(',') if part.strip())


def local_references(name, text, source=False):
    refs = []
    if name.endswith(('.html', '.svg')):
        parser = HTMLReferences()
        parser.feed(text)
        refs.extend(parser.refs)
    if name.endswith(('.webmanifest', 'manifest.json')):
        def walk(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    if key in ('src', 'start_url', 'scope', 'id', 'url') and isinstance(item, str):
                        refs.append(item)
                    else:
                        walk(item)
            elif isinstance(value, list):
                for item in value:
                    walk(item)
        walk(json.loads(text))
    if name.endswith(('.css', '.html', '.svg')):
        refs.extend(m[1].strip(' \t\r\n\'"') for m in re.finditer(r'url\(\s*([^)]*)\)', text))
        refs.extend(m[1] for m in re.finditer(r'''@import\s+["']([^"']+)["']''', text))
    if source or name.endswith(('.js', '.mjs')):
        for match in STRING.finditer(text):
            value = decoded(match[2])
            # Concrete app/API routes, emitted assets, and worker precache entries.
            if (value == '/' or re.fullmatch(r'/[A-Za-z0-9_][^\s\"\']*', value)) or (ASSET.search(value) and not source and not re.search(r'\s', value)):
                refs.append(value)
        if not source:
            refs.extend(m[1] for m in re.finditer(r'[#@]\s*sourceMappingURL=([^\s]+)', text))
    return sorted(set(refs))


def public_host(url):
    host = urlsplit(url).hostname
    if not host or host == 'localhost' or host.endswith(('.localhost', '.local', '.internal', '.ts.net')) or '.' not in host and ':' not in host:
        raise ValueError('Host is not a public internet name')
    addresses = socket.getaddrinfo(host, urlsplit(url).port or (443 if urlsplit(url).scheme in ('https', 'wss') else 80), type=socket.SOCK_STREAM)
    if any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
        raise ValueError('Host resolves to a non-public address')
    return dict(host=host, addresses=sorted({row[4][0] for row in addresses}))


def same_origin(left, right):
    def key(value):
        url = urlsplit(value)
        return url.scheme, url.hostname, url.port or (443 if url.scheme == 'https' else 80)
    return key(left) == key(right)


class SignInRedirect(Exception):
    def __init__(self, status, target, same_product):
        self.status, self.target, self.same_product = status, target, same_product


class AnonymousRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, origin=None):
        self.origin = origin

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if SIGNIN.search(newurl):
            raise SignInRedirect(code, newurl, bool(self.origin and same_origin(req.full_url, self.origin) and same_origin(newurl, self.origin)))
        public_host(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def anonymous_opener(origin=None):
    # No cookies, credentials, environment proxy or netrc. GET, never HEAD.
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), AnonymousRedirect(origin))


def probe(url, origin=None):
    evidence = dict(url=url, resolved=False)
    try:
        public_host(url)
        with anonymous_opener(origin).open(urllib.request.Request(url, headers={'User-Agent': 'customer-package-check'}), timeout=30) as response:
            evidence.update(status=response.status, final_url=response.geturl())
            evidence['resolved'] = 200 <= response.status < 300
    except SignInRedirect as redirect:
        evidence.update(status=redirect.status, redirect_target=redirect.target,
                        resolved=False,
                        auth_class='sign-in' if redirect.same_product else None,
                        resolution='Product sign-in route exists' if redirect.same_product else 'Redirects to external sign-in')
    except urllib.error.HTTPError as error:
        evidence.update(status=error.code, final_url=error.geturl())
        if error.code == 401 and origin and same_origin(error.geturl(), origin):
            evidence.update(resolved=False, auth_class='401', resolution='Product route requires authentication')
        elif error.code == 403 and error.headers.get('cf-mitigated', '').lower() == 'challenge':
            evidence.update(resolved=True, resolution='Public page has automated-client challenge',
                            headers={'cf-mitigated': error.headers['cf-mitigated']})
        else:
            evidence['error'] = str(error)
    except (OSError, ValueError, urllib.error.URLError) as error:
        evidence['error'] = str(error)
    return evidence


def api_base(origin):
    url = urljoin(origin, '/app/config.json')
    evidence = dict(config_url=url, apiPath='/v2', source='Default Server API base')
    try:
        public_host(url)
        with anonymous_opener().open(url, timeout=30) as response:
            config = json.load(response)
            evidence['status'] = response.status
            if isinstance(config.get('apiPath'), str):
                evidence.update(apiPath=config['apiPath'], source='Consumer runtime configuration')
    except (OSError, ValueError, urllib.error.URLError, SignInRedirect) as error:
        evidence['error'] = str(error)
    return urljoin(origin, evidence['apiPath'].rstrip('/') + '/'), evidence


def check(args):
    archive = args.package.read_bytes()
    allow_bytes = args.allowlist.read_bytes()
    accepted = json.loads(allow_bytes)['entries']
    report = dict(check='A', package_file=args.package.name, package_sha256=digest(archive),
                  source_commit=args.source_commit, origin=args.origin, files_read=[], skipped_files=[],
                  findings=[], runtime_references=[], unverified_product_routes=[], public_links_checked=0,
                  allowlist_sha256=digest(allow_bytes), accepted_findings=[])
    files, texts = {}, {}
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as tar:
        for member in sorted(tar.getmembers(), key=lambda row: row.name):
            if not member.isfile():
                continue
            name = posixpath.normpath(member.name).removeprefix('./')
            data = tar.extractfile(member).read()
            files[name] = data
            try:
                text = data.decode('utf-8')
                if '\0' in text:
                    raise UnicodeError('binary')
                texts[name] = text
                report['files_read'].append(name)
            except UnicodeError:
                report['skipped_files'].append(dict(file=name, sha256=digest(data)))
    seen_findings, seen_refs, probes = set(), set(), {}
    api_resolution = []
    controls = {}

    def finding(name, quote, reason):
        key = (name, quote, reason)
        if key in seen_findings:
            return
        seen_findings.add(key)
        row = dict(file=name, quote=quote, reason=reason)
        report['accepted_findings' if row in accepted else 'findings'].append(row)

    def runtime(name, value, reason, **evidence):
        key = (name, value, reason)
        if key not in seen_refs:
            seen_refs.add(key)
            report['runtime_references'].append(dict(file=name, quote=value, reason=reason, **evidence))

    def checked_probe(url, local):
        key = (url, local)
        if key not in probes:
            probes[key] = probe(url, args.origin if local else None)
        evidence = probes[key]
        if local and evidence.get('auth_class'):
            parsed = urlsplit(url)
            path = parsed.path
            prefix = path if path.endswith('/') or path == '/v2' else posixpath.dirname(path)
            prefix = prefix.rstrip('/') + '/'
            scope = (parsed.scheme, parsed.netloc, prefix)
            if scope not in controls:
                control_url = f'{parsed.scheme}://{parsed.netloc}{prefix}check-a-nonexistent-{secrets.token_hex(12)}'
                controls[scope] = probe(control_url, args.origin)
            control = controls[scope]
            discriminates = control.get('status') in (404, 410)
            evidence = dict(evidence, control_probe=control, resolved=discriminates,
                            unverified=not discriminates)
        return evidence

    def link(name, value, local=False, api_fragment=False):
        value = unescape(value)
        url = urljoin(args.origin, value) if local and args.origin else value
        if not local:
            # Only a placeholder in the host exempts host resolution. A dynamic
            # path never hides a concrete private or tailnet host.
            host = (urlsplit(url).hostname or '').lower()
            if value in ('http://', 'https://', 'ws://', 'wss://') or entire_host_placeholder(host):
                runtime(name, value, 'Placeholder host', resolved=True, evidence='Customer supplies the host')
                return
            if url.rstrip('/') in NAMESPACES:
                runtime(name, value, 'XML namespace identifier', resolved=True, evidence='W3C namespace, not a fetched resource')
                return
            if host in ('example.com', 'example.net', 'example.org') or host.endswith(('.example.com', '.example.net', '.example.org', '.example', '.invalid', '.test')):
                runtime(name, value, 'Reserved example domain', resolved=True, evidence='Reserved documentation/test identifier')
                return
            if placeholder(value) or urlsplit(url).scheme in ('ws', 'wss'):
                try:
                    host_evidence = public_host(url)
                except (OSError, ValueError) as error:
                    finding(name, value, 'Non-public or unresolved host: ' + str(error))
                    return
                if urlsplit(url).scheme in ('ws', 'wss'):
                    runtime(name, value, 'WebSocket host', resolved=True, evidence=host_evidence)
                else:
                    prefix = template_prefix(url)
                    prefix_key = (prefix, 'template-prefix')
                    if prefix_key not in probes:
                        probes[prefix_key] = probe(prefix, prefix)
                    prefix_probe = probes[prefix_key]
                    rejected = prefix_probe.get('status') in (404, 410) or (
                        prefix_probe.get('redirect_target') and
                        not same_origin(prefix, prefix_probe['redirect_target']))
                    runtime(name, value, 'Templated path prefix GET', resolved=not bool(rejected),
                            evidence=host_evidence, prefix_probe=prefix_probe,
                            resolution_scope='Concrete prefix only; templated segments are not verified')
                    if rejected:
                        finding(name, value, 'Templated path prefix is missing or redirects to external sign-in')

                return
        if local and not args.origin:
            runtime(name, value, 'Consumer origin required', resolved=False)
            finding(name, value, 'Runtime reference unresolved without --origin')
            return
        reason = 'Anonymous public GET'
        evidence = checked_probe(url, local)
        if local and api_fragment and evidence.get('status') == 404:
            if not api_resolution:
                api_resolution.append(api_base(args.origin))
            base, config_evidence = api_resolution[0]
            api_url = urljoin(base, value.lstrip('/'))
            evidence = dict(checked_probe(api_url, True), root_probe=evidence, api_base=config_evidence)
            reason = 'Server API runtime reference'
        if evidence.get('unverified'):
            row = dict(file=name, quote=value,
                       reason="behind the product's own authentication; existence not verifiable anonymously",
                       **evidence)
            if row not in report['unverified_product_routes']:
                report['unverified_product_routes'].append(row)
            return
        runtime(name, value, reason, **evidence)
        if not evidence['resolved']:
            finding(name, value, 'Reference does not resolve anonymously: ' + evidence.get('error', evidence.get('resolution', str(evidence.get('status')))))

    # SHA-256 of lowercase private host tokens; keep names out of public source.
    private_names = {
        '2c8c4f00dee0bb25cb5cda2ef243456e7fa9a11dbb37a24b159d3c35177a0393',
        '34831eccb70007e3ed06bb8ba0e2c80e661c440d09fb6513c96cd1fdeb5c57cc',
        '425f582e5c8a6b5a980f2cfe36b5f057b8052c7ba70ff2c9802c8f5ccf2178af',
        '833dc869548f1c4cf789a9fed733def2aae92697070cb31066b883ea6f91d4aa',
        '8b3d8d8d557b66d3a2524117171e1ad4cb6affb18b29f5ef2196755736d649ef',
        'b6ff9914366deb5d4d4a43d7d44c85ec462977d28600694816168ff707ade897',
        'c0d93ea09e20eb4c5ca5b8f26dead01bd67c5599fadc8ceb44ba7e24d48722fc',
        'c6c2307ac025abfed680cb646bc38ca3c3d6e02662a0f2faa143dcff22268a49',
        'c9bc5884fe86a6255d97633cb65e61d4a73f7eca69206fdfdc692d5bc6c6ec67',
        'd2f447346a412ee95872a46a3e2fa1348d08af52ff6ab3edd4dc48ed30c8660a',
        'e5f3fb38acf855bcada5710aad0bb6ef29e18a4a71e646df138d4e0fa88c66c2',
        'fe05771a3d1c86c1f2849cb099d8f5377f65e461ba999dbacf8337cdd501743e',
    }
    for name, text in texts.items():
        surfaces = [(name, text, False)]
        if name.endswith('.map'):
            sourcemap = json.loads(text)
            surfaces = [(name, json.dumps({k: v for k, v in sourcemap.items() if k != 'sourcesContent'}), False)]
            surfaces.extend((f'{name}#sourcesContent[{i}]', content, True)
                            for i, content in enumerate(sourcemap.get('sourcesContent', [])) if isinstance(content, str))
        for label, content, source in surfaces:
            # The raw map is JSON-escaped; decoded source surfaces are checked separately.
            raw_content = content
            content = decoded(content)
            for token in re.findall(r'[A-Za-z]+', content):
                if digest(token.lower().encode()) in private_names:
                    finding(label, token, 'Internal host name in shipped text')
            for match in RECORD.finditer(content):
                finding(label, match[0], 'Internal record identifier in shipped text')
            for value in sorted(set(bare_private_references(content))):
                finding(label, value, 'Private address or tailnet name in shipped text')
            for match in URL.finditer(content):
                value = match[0].rstrip('.,;:')
                # Closing prose delimiters aren't part of a URL; balanced URL parentheses are.
                while value.endswith(')') and value.count(')') > value.count('('):
                    value = value[:-1]
                link(label, value)
            if name.endswith('.map') and not source:
                continue
            for value in local_references(name, raw_content, source):
                if not value or value.startswith(('#', 'data:', 'blob:', 'mailto:', 'tel:', 'javascript:')):
                    continue
                if value.startswith(('http:', 'https:', 'ws:', 'wss:', '//')):
                    link(label, 'https:' + value if value.startswith('//') else value)
                    continue
                if placeholder(value):
                    runtime(label, value, 'Placeholder token', resolved=True, evidence='Literal template requires customer substitution')
                    continue
                path = unquote(urlsplit(value).path)
                if path.startswith('/app/'):
                    target = posixpath.normpath(path[len('/app/'):])
                elif path.startswith('/'):
                    target = None
                else:
                    target = posixpath.normpath(posixpath.join(posixpath.dirname(name), path))
                if target in files:
                    continue
                if path.startswith('/'):
                    link(label, value, local=True, api_fragment=value in api_fragments(raw_content))
                else:
                    finding(label, value, 'Local reference absent from archive under /app/')
    report['public_links_checked'] = len(probes)
    report['result'] = 'fail' if report['findings'] else 'pass'
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', type=Path)
    parser.add_argument('--source-commit', required=True)
    parser.add_argument('--origin', help='Consumer origin, e.g. https://app.harklight.net')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--allowlist', type=Path, default=Path(__file__).resolve().parents[1] / 'packaging/customer-boundary-allowlist.json')
    args = parser.parse_args()
    report = check(args)
    args.output.write_text(json.dumps(report, indent=2, sort_keys=True) + '\n')
    print(f"Check A: {report['result']}; {len(report['findings'])} findings; {args.output}")
    return int(report['result'] != 'pass')


if __name__ == '__main__':
    raise SystemExit(main())
