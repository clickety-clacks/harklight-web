#!/usr/bin/env python3
"""Check A on exact Web archive bytes. Only the product owner may accept passages."""
import argparse
import hashlib
from html import unescape
from html.parser import HTMLParser
import ipaddress
import json
from pathlib import Path
import posixpath
import re
import socket
import tarfile
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlsplit, unquote

RECORD = re.compile(r'\b(?:wi|asg|att|art|dr|s)_[0-9a-f]{8}(?:-[0-9a-f-]{27,})?\b')
URL = re.compile(r'''https?://(?:<[^>\s]+>|[^\s<>`"'\\])+''')
STRING = re.compile(r'''(["'`])((?:\\.|(?!\1)[^\\])*?)\1''', re.S)
ASSET = re.compile(r'\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|webmanifest|html)(?:[?#].*)?$', re.I)
SIGNIN = re.compile(r'/(?:login|signin|sign-in|sign_in)(?:[/?#]|$)', re.I)
NAMESPACES = {'http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml',
              'http://www.w3.org/1998/Math/MathML', 'http://www.w3.org/1999/xlink'}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def placeholder(value):
    return bool(re.search(r'<[^>]*>|\$[\w{]|\{[^}]*\}|\.\.\.', value))


def decoded(value):
    # JS/JSON literal escapes relevant to references, without interpreting regexes.
    value = re.sub(r'\\u([0-9a-fA-F]{4})', lambda m: chr(int(m[1], 16)), value)
    value = re.sub(r'\\x([0-9a-fA-F]{2})', lambda m: chr(int(m[1], 16)), value)
    return value.replace('\\/', '/').replace('\\"', '"').replace("\\'", "'").replace('\\n', '\n')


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
    addresses = socket.getaddrinfo(host, urlsplit(url).port or (443 if url.startswith('https:') else 80), type=socket.SOCK_STREAM)
    if any(not ipaddress.ip_address(row[4][0]).is_global for row in addresses):
        raise ValueError('Host resolves to a non-public address')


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
                        resolved=redirect.same_product,
                        resolution='Product sign-in route exists' if redirect.same_product else 'Redirects to external sign-in')
    except urllib.error.HTTPError as error:
        evidence.update(status=error.code, final_url=error.geturl())
        if error.code == 401 and origin and same_origin(error.geturl(), origin):
            evidence.update(resolved=True, resolution='Product route requires authentication')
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
                  findings=[], runtime_references=[], public_links_checked=0,
                  allowlist_sha256=digest(allow_bytes), accepted_findings=[])
    files, texts = {}, {}
    with tarfile.open(args.package, 'r:gz') as tar:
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

    def link(name, value, local=False):
        value = unescape(value)
        url = urljoin(args.origin, value) if local and args.origin else value
        if placeholder(value) or value in ('http://', 'https://'):
            runtime(name, value, 'Placeholder token', resolved=True, evidence='Literal template requires customer substitution')
            return
        if not local:
            host = (urlsplit(url).hostname or '').lower()
            if url.rstrip('/') in NAMESPACES:
                runtime(name, value, 'XML namespace identifier', resolved=True, evidence='W3C namespace, not a fetched resource')
                return
            if host in ('example.com', 'example.net', 'example.org') or host.endswith(('.example.com', '.example.net', '.example.org', '.example', '.invalid', '.test')):
                runtime(name, value, 'Reserved example domain', resolved=True, evidence='Reserved documentation/test identifier')
                return
        if local and not args.origin:
            runtime(name, value, 'Consumer origin required', resolved=False)
            finding(name, value, 'Runtime reference unresolved without --origin')
            return
        key = (url, local)
        if key not in probes:
            probes[key] = probe(url, args.origin if local else None)
        evidence = probes[key]
        reason = 'Anonymous public GET'
        if local and evidence.get('status') == 404:
            if not api_resolution:
                api_resolution.append(api_base(args.origin))
            base, config_evidence = api_resolution[0]
            api_url = urljoin(base, value.lstrip('/'))
            api_key = (api_url, True)
            if api_key not in probes:
                probes[api_key] = probe(api_url, args.origin)
            if probes[api_key]['resolved']:
                evidence = dict(probes[api_key], root_probe=evidence, api_base=config_evidence)
                reason = 'Server API runtime reference'
            else:
                evidence = dict(evidence, api_probe=probes[api_key], api_base=config_evidence)
        runtime(name, value, reason, **evidence)
        if not evidence['resolved']:
            finding(name, value, 'Reference does not resolve anonymously: ' + evidence.get('error', evidence.get('resolution', str(evidence.get('status')))))

    for name, text in texts.items():
        surfaces = [(name, text, False)]
        if name.endswith('.map'):
            sourcemap = json.loads(text)
            surfaces = [(name, json.dumps({k: v for k, v in sourcemap.items() if k != 'sourcesContent'}), False)]
            surfaces.extend((f'{name}#sourcesContent[{i}]', content, True)
                            for i, content in enumerate(sourcemap.get('sourcesContent', [])) if isinstance(content, str))
        for label, content, source in surfaces:
            # The raw map is JSON-escaped; decoded source surfaces are checked separately.
            content = decoded(content) if name.endswith('.map') and not source else content
            for match in RECORD.finditer(content):
                finding(label, match[0], 'Internal record identifier in shipped text')
            for match in URL.finditer(content):
                value = match[0].rstrip('.,;:')
                # Closing prose delimiters aren't part of a URL; balanced URL parentheses are.
                while value.endswith(')') and value.count(')') > value.count('('):
                    value = value[:-1]
                link(label, value)
            if name.endswith('.map') and not source:
                continue
            for value in local_references(name, content, source):
                if not value or value.startswith(('#', 'data:', 'blob:', 'mailto:', 'tel:', 'javascript:')):
                    continue
                if value.startswith(('http:', 'https:', '//')):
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
                    link(label, value, local=True)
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
