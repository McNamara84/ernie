"""Build the DataCite 4.7 XSD profile from the pinned XSD, without network I/O."""

import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
XSD = ROOT / "resources/data/scheme/datacite-4.7"
OUT = ROOT / "resources/data/scheme/datacite/4.7/v2"
PACKAGE = ROOT / "packages/datacite-profile"
BASE = "https://dataservices.gfz.de/schemas/datacite/4.7/v2/"
XS = "{http://www.w3.org/2001/XMLSchema}"
DRAFT = "https://json-schema.org/draft/2020-12/schema"
STRING = {"type": "string"}
SCALAR = {"type": "string", "pattern": r"^[^\x00-\x08\x0b\x0c\x0e-\x1f" + "\ufffe\uffff" + r"]*(?![\s\S])"}
ROOT_PATH = "resource"
WRAPPERS = set("creators titles subjects contributors dates alternateIdentifiers relatedIdentifiers sizes formats rightsList descriptions geoLocations fundingReferences relatedItems".split())
OBJECT_VALUES = set("title resourceType nameIdentifier affiliation subject date alternateIdentifier relatedIdentifier rights description relatedItemIdentifier".split())
FLAT = {"creatorName": "name", "contributorName": "name", "funderIdentifier": "funderIdentifier", "awardNumber": "awardNumber", "number": "number"}
ALIASES = {"xml:lang": "lang", "schemeURI": "schemeUri", "valueURI": "valueUri", "rightsURI": "rightsUri", "awardURI": "awardUri"}
ENUMS = {}
NODES = {}
DESCRIPTIONS = {}


def dump(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def obj(properties, required=()):
    result = {"type": "object", "properties": properties, "additionalProperties": False}
    if required:
        result["required"] = list(required)
    return result


def arr(items, minimum=0):
    result = {"type": "array", "items": items}
    if minimum:
        result["minItems"] = minimum
    return result


def ref(path):
    return {"$ref": "#/$defs/" + path.replace("/", ".")}


def choice(*options):
    return {"anyOf": list(options)}


def first(e, *paths):
    return next((found for path in paths if (found := e.find(path)) is not None), None)


def inventory():
    schema = ET.parse(XSD / "metadata.xsd").getroot()
    types = {x.get("name"): x for x in schema if x.get("name") and x.tag != XS + "element"}
    for include in schema.findall(XS + "include"):
        for enum in ET.parse(XSD / include.get("schemaLocation")).getroot().findall(XS + "simpleType"):
            ENUMS[enum.get("name")] = [v.get("value") for v in enum.iter(XS + "enumeration")]

    def visit(element, path):
        name = element.get("name")
        documentation = element.find(f"{XS}annotation/{XS}documentation")
        DESCRIPTIONS[path] = " ".join("".join(documentation.itertext()).split()) if documentation is not None else ""
        kind = element.get("type")
        complex_type = element.find(XS + "complexType")
        if kind in types and types[kind].tag == XS + "complexType":
            complex_type = types[kind]
        restricted = element.find(f"{XS}simpleType/{XS}restriction")
        if restricted is not None:
            kind = restricted.get("base")
        attributes = {}
        children = {}
        order = None
        if complex_type is not None:
            extension = complex_type.find(f"{XS}simpleContent/{XS}extension")
            group = first(complex_type, XS + "all", XS + "sequence", XS + "choice")
            if extension is not None:
                kind = extension.get("base")
            elif complex_type.get("mixed") == "true":
                kind = "mixed"
            elif group is not None:
                kind = "record"
            else:
                kind = "empty"
            for a in (extension if extension is not None else complex_type).findall(XS + "attribute"):
                key = a.get("name") or a.get("ref")
                attributes[key] = [a.get("type", "xml:lang" if key == "xml:lang" else "xs:string"), a.get("use") == "required"]
            if group is not None:
                order = group.tag.removeprefix(XS)
                if order == "choice" and name not in ("description", "geoLocation"):
                    raise ValueError(f"Unmapped choice at {path}")
                for child in group:
                    if child.tag != XS + "element":
                        raise ValueError(f"Unsupported particle at {path}: {child.tag}")
                    key = child.get("name")
                    if child.get("maxOccurs", "1") not in ("1", "unbounded") or not key:
                        raise ValueError(f"Unsupported occurrence or element reference at {path}")
                    children[key] = [int(child.get("minOccurs", 1)), child.get("maxOccurs") == "unbounded" or order == "choice"]
                    visit(child, path + "/" + key)
        if kind is None:
            kind = "any"
            # The XSD uses xsi:type at these two declarations. Their effective
            # type is anyType. Recognize conventional unqualified attributes as
            # strings while preserving every other attribute in the XML header.
            if name in ("nameIdentifier", "affiliation"):
                for a in types[name].iter(XS + "attribute"):
                    attributes[a.get("name")] = ["xs:string", False]
        mode = "scalar"
        if kind == "record":
            mode = "group" if name in WRAPPERS else "record"
        if name in OBJECT_VALUES or path == "resource/publisher":
            mode = "object"
        if name in FLAT:
            mode = "flat"
        if name in ("geoLocation", "geoLocationPolygon"):
            mode = name
        value_key = {"affiliation": "name"}.get(name, FLAT.get(name, name))
        if path == "resource/publisher":
            value_key = "name"
        key = {"resourceType": "types", "identifier": "doi"}.get(name, FLAT.get(name, name))
        if name == "affiliation":
            key = "affiliation"
        if name == "nameIdentifier":
            key = "nameIdentifiers"
        NODES[path] = {"kind": kind, "mode": mode, "key": key, "valueKey": value_key,
                       "attributes": attributes, "children": children, "order": order}
    visit(schema.find(XS + "element"), ROOT_PATH)


def simple(kind):
    if kind in ENUMS:
        return {"enum": ENUMS[kind]}
    if kind == "nonemptycontentStringType":
        return {**SCALAR, "minLength": 1}
    if kind in ("xs:language", "xml:lang"):
        lang = r"[A-Za-z]{1,8}(?:-[A-Za-z0-9]{1,8})*"
        pattern = r"^[ \t\r\n]*" + lang + r"[ \t\r\n]*(?![\s\S])"
        return choice({"const": ""}, {"type": "string", "pattern": pattern}) if kind == "xml:lang" else {"type": "string", "pattern": pattern}
    if kind == "yearType":
        # Unicode decimal digits are validated by the reference XSD.
        return STRING
    if kind not in {"xs:string", "xs:anyURI", "any", "mixed", "empty", "longitudeType", "latitudeType"}:
        raise ValueError(f"Unmapped XSD type {kind}")
    return SCALAR


def json_attr(name, path):
    if name == "schemeURI" and path.endswith("/relatedItemIdentifier"):
        return name
    return ALIASES.get(name, name)


def data_schema(ld):
    header = {"prefix": STRING, "namespaces": {"type": "object", "additionalProperties": STRING},
              "attributes": {"type": "object", "additionalProperties": SCALAR}}
    content = arr(choice(SCALAR, ref("xmlNode")))
    defs = {"xmlNode": obj({"name": STRING, **header, "content": content}, ["name"])}

    def descriptor(path):
        n = NODES[path]
        kind, mode = n["kind"], n["mode"]
        root = path == ROOT_PATH
        meta = dict(header)
        if root:
            meta["doctype"] = STRING
        props, required = {}, []
        attr_props = {(a.removeprefix("xml:") if ld else json_attr(a, path)): simple(t) for a, (t, _) in n["attributes"].items()}
        attr_req = [a.removeprefix("xml:") if ld else json_attr(a, path) for a, (_, req) in n["attributes"].items() if req]
        if ld and attr_props:
            props["attrs"] = obj(attr_props, attr_req)
            if attr_req:
                required.append("attrs")
        if not ld:
            props.update(attr_props)
            required.extend(attr_req)
        if root:
            if ld:
                props.update({"@context": {"const": BASE + "context.jsonld"}, "@type": {"const": "Resource"}})
                required.extend(["@context", "@type"])
            else:
                props["$schema"] = {"const": BASE + "schema.json"}
                required.append("$schema")
        if kind in ("any", "mixed"):
            meta["content"] = content
        deps = {}
        if kind == "record":
            children = n["children"]
            for xml, (minimum, many) in children.items():
                sub = path + "/" + xml
                child = NODES[sub]
                key = xml if ld else child["key"]
                item = ref(sub)
                if not ld and child["mode"] == "flat":
                    for a, (t, req) in child["attributes"].items():
                        ak = json_attr(a, sub)
                        props[ak] = simple(t)
                        deps[ak] = [key]
                        if req:
                            deps.setdefault(key, []).append(ak)
                if not ld and root and xml == "identifier":
                    props["doi"] = {**SCALAR, "minLength": 1}
                    meta["identifier"] = obj({"value": {**SCALAR, "minLength": 1}, "identifierType": SCALAR, "gfzXml": obj(header)}, ["value", "identifierType"])
                    continue
                if not ld and root and xml == "publicationYear":
                    meta["publicationYearLexical"] = STRING
                props[key] = arr(item, minimum) if many else item
                if minimum:
                    required.append(key)
            if mode == "geoLocation":
                choices = [obj({k: ref(path + "/" + k)}, [k]) for k in children]
                ordered = arr(choice(*choices))
                if ld:
                    props = {"geoChildren": ordered}
                    required = ["geoChildren"]
                else:
                    props = {k: ref(path + "/" + k) for k in children}
                    meta["geoChildren"] = ordered
            if not ld and mode == "group":
                xml = next(iter(children))
                core = arr(ref(path + "/" + xml), children[xml][0])
                return choice(core, obj({"items": core, "gfzXml": obj(meta)}, ["items", "gfzXml"]))
            if not ld and mode == "geoLocationPolygon":
                point = obj({"polygonPoint": ref(path + "/polygonPoint")}, ["polygonPoint"])
                inside = obj({"inPolygonPoint": ref(path + "/inPolygonPoint")}, ["inPolygonPoint"])
                core = {**arr(choice(point, inside), 4), "contains": point, "minContains": 4,
                        "allOf": [{"contains": inside, "minContains": 0, "maxContains": 1}]}
                return choice(core, obj({"items": core, "gfzXml": obj(meta)}, ["items", "gfzXml"]))
        else:
            value = simple(kind)
            if ld:
                if "xml:lang" in n["attributes"]:
                    value = choice(value, obj({"@value": value, "@language": STRING}, ["@value", "@language"]))
                key = "value"
            else:
                key = n["valueKey"] if mode == "object" else "value"
                if path == "resource/publicationYear":
                    value = {"type": "integer", "minimum": 0, "maximum": 9999}
                if kind in ("latitudeType", "longitudeType"):
                    value = {"type": "number"}
                    meta["lexical"] = STRING
            props[key] = value
            if kind not in ("mixed", "any"):
                required.append(key)
            if not ld and mode in ("flat", "scalar"):
                boxed = obj({key: value, "gfzXml": obj(meta)}, ["gfzXml"])
                return choice(value, boxed)
        props["gfzXml"] = obj(meta)
        result = obj(props, required)
        if not ld and root:
            result["oneOf"] = [{"required": ["doi"]}, {"required": ["gfzXml"], "properties": {"gfzXml": {"required": ["identifier"]}}}]
        if deps:
            result["dependentRequired"] = deps
        if kind in ("mixed", "any"):
            result["oneOf"] = [{"required": [key]}, {"required": ["gfzXml"], "properties": {"gfzXml": {"required": ["content"]}}}]
        return result

    for path in NODES:
        defs[path.replace("/", ".")] = descriptor(path)
    file = "schema-jsonld.json" if ld else "schema.json"
    format_name = "JSON-LD" if ld else "JSON"
    return {"$schema": DRAFT, "$id": BASE + file, "title": f"DataCite 4.7 {format_name} (XSD profile)",
            "$comment": "Structural validation. Complete validation also decodes the original input, validates it against the pinned XSD and checks canonical re-encoding.",
            "$ref": "#/$defs/resource", "$defs": defs}


def context():
    prop = "https://w3id.org/tib/datacite/property/"
    ctx = {"@version": 1.1, "@protected": True, "Resource": "https://w3id.org/tib/datacite/class/Resource",
           "attrs": "@nest", "value": "http://www.w3.org/1999/02/22-rdf-syntax-ns#value",
           "lang": "http://purl.org/dc/terms/language", "gfzXml": {"@id": BASE + "terms/xml", "@type": "@json"},
           "geoChildren": {"@id": BASE + "terms/geoChildren", "@container": "@list"}}
    repeated = {child for n in NODES.values() for child, (_, many) in n["children"].items() if many and n["order"] != "choice"}
    for path, n in NODES.items():
        term = path.split("/")[-1]
        if term != "resource":
            iri = BASE + "terms/" + term if term in WRAPPERS else prop + term
            ctx[term] = {"@id": iri, "@container": "@list"} if term in repeated else iri
        for key in n["attributes"]:
            if key != "xml:lang":
                ctx[key] = prop + key
    return {"@context": ctx}


def field_reference():
    fields = []
    terms = context()["@context"]

    def visit(path, jp, lp, minimum=1, many=False):
        node = NODES[path]
        name = path.split("/")[-1]
        term = terms.get(name, terms["Resource"])
        entry = {"xml": "/" + path, "json": jp, "jsonld": lp, "name": name,
                 "min": minimum, "max": "*" if many else "1", "type": node["kind"],
                 "description": DESCRIPTIONS[path], "term": term, "values": ENUMS.get(node["kind"], [])}
        entry["xmlExtension"] = jp + ".gfzXml"
        entry["jsonType"] = ("integer" if path == "resource/publicationYear" else
                             "number" if node["kind"] in ("latitudeType", "longitudeType") else
                             "array" if node["mode"] in ("group", "geoLocationPolygon") else
                             "object" if node["mode"] == "object" or node["kind"] == "record" else "string")
        entry["jsonldType"] = "object"
        entry["restType"] = "string" if path == "resource/publicationYear" else entry["jsonType"]
        entry["extensionMembers"] = ["prefix", "namespaces", "attributes"]
        if node["kind"] in ("any", "mixed"):
            entry["extensionMembers"].append("content")
        if name == "resource":
            entry["extensionMembers"].extend(["identifier", "publicationYearLexical", "doctype"])
        if node["mode"] == "geoLocation":
            entry["extensionMembers"].append("geoChildren")
        if node["kind"] in ("latitudeType", "longitudeType"):
            entry["extensionMembers"].append("lexical")
        fields.append(entry)
        if name != "br":
            entry["rest"] = "data.attributes" + jp[1:]
        if node["mode"] == "object":
            entry["restValue"] = "data.attributes" + jp[1:] + "." + node["valueKey"]
        if node["kind"] not in ("record", "mixed") and node["mode"] == "object":
            entry["jsonValue"] = jp + "." + node["valueKey"]
        for attr, (kind, needed) in node["attributes"].items():
            alias = json_attr(attr, path)
            parent = jp.rsplit(".", 1)[0] if node["mode"] == "flat" else jp
            attrpath = "$.gfzXml.identifier.identifierType" if path == "resource/identifier" else parent + "." + alias
            fields.append({"xml": "/" + path + "/@" + attr, "json": attrpath,
                           "jsonld": lp + ".attrs." + attr.removeprefix("xml:"), "name": attr,
                           "min": int(needed), "max": "1", "type": kind, "description": "",
                           "values": ENUMS.get(kind, []), "term": terms[attr.removeprefix("xml:")],
                           "jsonType": "string", "jsonldType": "string", "restType": "string"})
            if path != "resource/identifier" and not ("/relatedItem/" in path and name in ("creatorName", "contributorName") and attr == "xml:lang"):
                fields[-1]["rest"] = "data.attributes" + attrpath[1:]
        for child, (needed, repeated) in node["children"].items():
            sub = path + "/" + child
            suffix = "[]" if repeated else ""
            json_path = jp + "." + NODES[sub]["key"] + suffix
            ld_path = lp + "." + child + suffix
            if node["mode"] == "group":
                json_path = jp + "[]"
            if node["mode"] == "geoLocation":
                json_path = jp + "." + child
                ld_path = lp + ".geoChildren[]." + child
            if node["mode"] == "geoLocationPolygon":
                json_path = jp + "[]." + child
            if node["kind"] == "mixed":
                json_path, ld_path = jp + ".gfzXml.content[]", lp + ".gfzXml.content[]"
            visit(sub, json_path, ld_path, needed, repeated)
    visit("resource", "$", "$")
    return fields


def publish(name, content):
    dest = OUT / name
    if "--check" in sys.argv:
        if not dest.is_file() or dest.read_bytes() != content:
            raise SystemExit(f"Outdated published artifact: {name}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(content)


def sha(content):
    return hashlib.sha256(content).hexdigest()


def build_package():
    assets = {name: (OUT / name).read_bytes() for name in
              ("schema.json", "schema-jsonld.json", "context.jsonld", "profile.json", "profile-map.json")}
    assets["README.md"] = (PACKAGE / "README.md").read_bytes()
    assets.update({"xsd/" + p.relative_to(XSD).as_posix(): p.read_bytes() for p in XSD.rglob("*.xsd")})
    for path in sorted((OUT / "examples").glob("*")):
        assets["examples/" + path.name] = path.read_bytes()
    sources = {name: (PACKAGE / name).read_bytes() for name in ("validate.php", "COPYING")}
    sources["CheckDataCiteXsd.java"] = (ROOT / "scripts/CheckDataCiteXsd.java").read_bytes()
    for name in ("Services/DataCiteJsonLdContextService.php", "Services/DataCiteJsonLdToJsonConverterService.php",
                 "Services/DoiSuggestionService.php", "Exceptions/JsonLdConversionException.php"):
        sources["legacy/" + name] = (ROOT / "app" / name).read_bytes()
    for path in (ROOT / "app/Support/DataCite/Profile").glob("*.php"):
        sources["src/" + path.name] = path.read_bytes()
    lock = json.loads((ROOT / "composer.lock").read_bytes())
    libraries = {}
    for package in lock["packages"]:
        if package["name"] not in {"opis/json-schema", "opis/uri", "opis/string"}:
            continue
        directory = ROOT / "vendor" / package["name"]
        if not (directory / "src").is_dir():
            raise SystemExit("Install composer.lock dependencies before building the offline validator")
        libraries[package["name"]] = {"version": package["version"], "commit": package["source"]["reference"], "license": package["license"]}
        for p in directory.rglob("*"):
            if p.is_file() and (p.relative_to(directory).parts[0] == "src" or p.name in ("LICENSE", "NOTICE")):
                sources[p.relative_to(ROOT).as_posix()] = p.read_bytes()
    mimes = {".md": "text/plain", ".json": "application/json", ".jsonld": "application/ld+json",
             ".xsd": "application/xml", ".xml": "application/xml", ".zip": "application/zip"}

    def files():
        return {k: {"sha256": sha(v), "bytes": len(v), "mediaType": "application/schema+json" if k in
                    ("schema.json", "schema-jsonld.json") else mimes[Path(k).suffix]} for k, v in sorted(assets.items())}

    manifest = {"standard": "DataCite Metadata Schema", "version": "4.7", "revision": "v2",
                "validator": "DataCite 4.7 (XSD profile, v2)", "libraries": libraries,
                "xsdSource": "https://schema.datacite.org/meta/kernel-4.7/",
                "xsdPublication": "https://doi.org/10.14454/28a4-kd32",
                "xsdRights": {"source": "https://api.datacite.org/dois/10.14454/28a4-kd32",
                              "rightsList": [], "checked": "2026-12-06"},
                "mappingReviewed": "2026-12-06", "validatorLicense": "GPL-3.0-or-later",
                "contextAttribution": "TIB DataCite Linked Data, @selgebali and contributors, CC BY 4.0; GFZ v2 terms and containers.",
                "mappingSource": "https://support.datacite.org/docs/datacite-xml-to-json-mapping",
                "contextSource": "https://github.com/TIBHannover/datacite/tree/6dccaf6acf220a6249644b12f8aef4210a999e8d",
                "files": files()}
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, blob in sorted({**assets, **sources, "manifest.json": dump(manifest)}.items()):
            info = zipfile.ZipInfo(name, (2026, 3, 3, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            # Stored entries make the published digest independent of the host zlib version.
            archive.writestr(info, blob, compress_type=zipfile.ZIP_STORED)
    assets["datacite-4.7-v2.zip"] = buffer.getvalue()
    manifest["files"] = files()
    for name, blob in {**assets, "manifest.json": dump(manifest)}.items():
        publish(name, blob)


def write_artifacts():
    inventory()
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in [("profile.json", NODES), ("schema.json", data_schema(False)),
                       ("schema-jsonld.json", data_schema(True)), ("context.jsonld", context())]:
        publish(name, dump(data))
    mapping = {"fields": field_reference(), "artifacts": {
        name: sha((OUT / name).read_bytes()) for name in ("schema.json", "schema-jsonld.json", "context.jsonld")}}
    publish("profile-map.json", dump(mapping))
    if "--package" in sys.argv:
        build_package()


if __name__ == "__main__":
    write_artifacts()
