#!/usr/bin/env python3
"""Check source-backed graph coverage for original TI-Nspire XML ZIPs.

Usage: python tools/audit-lua-document-graphs.py ProbasMaster.zip SuperEspace.zip "ABA Logique Nspire 2 (1).zip"
No script contents are written to the repository or executed by this audit.
Node 18+ is required. This checks syntax and structural coverage, not runtime equivalence.
"""
import argparse
import json
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parent.parent
NODE_AUDIT = r"""
import {readFileSync} from 'node:fs';
import {parse} from './vendor/luaparse/index.js';
import {sourceProgramUnits,sourceFunctions,sourceFunctionGraph,applySourcePatches} from './src/lua-visual-builder/source-graph.js';
import {analyzeLuaImport,projectFromImport} from './src/lua-visual-builder/importer.js';
import {generateLua} from './src/lua-visual-builder/generator.js';
import {openUniversalLua,compileLuaSyntaxGraph,saveUniversalLua} from './src/lua-visual-builder/lua-universal.js';
const input=JSON.parse(readFileSync(0,'utf8')),source=input.source;
const ast=parse(source,{luaVersion:'5.1',ranges:true,locations:true,scope:true,encodingMode:'none'});
const units=sourceProgramUnits(source),functions=sourceFunctions(source);
let totalNodes=0,totalEdges=0,largestGraph=0,fields=0,retained=0;
for(const unit of units){
 const graph=sourceFunctionGraph(source,unit.id),ids=new Set(graph.nodes.map(n=>n.id));
 if(ids.size!==graph.nodes.length)throw Error('Duplicate node ID in '+unit.name);
 if(graph.edges.some(e=>!ids.has(e.from)||!ids.has(e.to)))throw Error('Dangling edge in '+unit.name);
 if(graph.nodes.some(n=>n.code!==source.slice(n.start,n.end)))throw Error('Source range mismatch in '+unit.name);
 totalNodes+=graph.nodes.length;totalEdges+=graph.edges.length;largestGraph=Math.max(largestGraph,graph.nodes.length);
 fields+=graph.nodes.reduce((sum,n)=>sum+n.fields.length,0);retained+=graph.retained;
}
if(applySourcePatches(source,[])!==source)throw Error('Unedited token round trip changed source');
const report=analyzeLuaImport(source,{filename:input.name+'.lua'});
if(report.diagnostics.some(d=>d.severity==='error'))throw Error('Import analysis error: '+JSON.stringify(report.diagnostics));
const project=projectFromImport(report),regenerated=generateLua(project,{metadata:false});
const exact=regenerated===source;
const universal=openUniversalLua(project),universalNodes=Object.values(universal.nodes),universalExact=compileLuaSyntaxGraph(universal)===source;
if(!universalExact)throw Error('Universal syntax graph round-trip changed unedited Lua');
const probe=JSON.parse(JSON.stringify(project)),draft=openUniversalLua(probe),literal=Object.values(draft.nodes).find(n=>n.type==='NumericLiteral');let universalEdited=false;
if(literal){literal.fields.literal=literal.fields.literal==='42'?'43':'42';const edited=saveUniversalLua(probe,draft);universalEdited=edited!==source&&compileLuaSyntaxGraph(openUniversalLua(probe))===edited;if(!universalEdited)throw Error('Universal structural edit did not round-trip');}
parse(regenerated,{luaVersion:'5.1',encodingMode:'none'});
console.log(JSON.stringify({document:input.name,lines:source.split(/\r?\n/).length,characters:source.length,tiSymbols:input.symbols,functions:functions.length,programUnits:units.length,topLevelStatements:ast.body.length,totalNodes,totalEdges,largestGraph,editableFieldOccurrences:fields,retainedStructuralNodes:retained,originalSourceExact:exact,universalNodes:universalNodes.length,universalKinds:[...new Set(universalNodes.map(n=>n.type))],universalExact,universalEdited,importMode:report.mode,diagnostics:report.diagnostics,runtimeVerified:false,nativeGraphEquivalenceVerified:false}));
if(!exact)process.exitCode=2;
"""

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("documents", nargs="+", type=Path)
    args = parser.parse_args()
    failed = False
    for path in args.documents:
        try:
            found = 0
            with zipfile.ZipFile(path) as archive:
                for info in archive.infolist():
                    if not info.filename.lower().endswith(".xml") or not Path(info.filename).name.lower().startswith("problem"):
                        continue
                    if info.file_size > 20_000_000:
                        raise ValueError("XML member exceeds 20 MB audit limit")
                    root = ET.fromstring(archive.read(info))
                    symbols = len(root.findall("{urn:TI.Problem}sym/{urn:TI.Problem}e"))
                    scripts = root.findall(".//{urn:TI.ScriptApp}script")
                    for index, script in enumerate(scripts, start=1):
                        found += 1
                        payload = {"name": f"{path.stem}/{Path(info.filename).name}#{index}", "source": script.text or "", "symbols": symbols}
                        result = subprocess.run(["node", "--input-type=module", "-e", NODE_AUDIT], cwd=ROOT, input=json.dumps(payload, ensure_ascii=True), text=True, capture_output=True, timeout=120)
                        if result.stdout:
                            print(result.stdout.strip())
                        if result.returncode:
                            failed = True
                            print(json.dumps({"document":payload["name"],"exit":result.returncode,"error":result.stderr.strip()}))
            if not found:
                raise ValueError('No Lua scripts found in document')
        except (OSError, ValueError, zipfile.BadZipFile, ET.ParseError, subprocess.TimeoutExpired) as exc:
            failed = True
            print(json.dumps({"document":str(path),"error":str(exc)}))
    return 1 if failed else 0

if __name__ == "__main__":
    raise SystemExit(main())
