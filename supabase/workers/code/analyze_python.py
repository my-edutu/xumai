"""Parse source as data for the isolated grading worker's static review."""
import ast
import io
import json
import keyword
import resource
import sys
import tokenize

resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
source = sys.stdin.read(64001)
if len(source) > 64000:
    raise ValueError("Input too large")
tokens, notes = [], []
status = "parsed"
try:
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type in (tokenize.NAME, tokenize.OP, tokenize.NUMBER, tokenize.STRING):
            tokens.append('id' if token.type == tokenize.NAME and not keyword.iskeyword(token.string) else token.string)
        elif token.type in (tokenize.INDENT, tokenize.DEDENT):
            tokens.append(tokenize.tok_name[token.type])
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if len(notes) >= 24:
            break
        if isinstance(node, ast.ExceptHandler) and len(node.body) == 1 and isinstance(node.body[0], ast.Pass):
            notes.append({'rule': 'empty_error_handler', 'line': node.lineno})
        for prop in ('body', 'orelse', 'finalbody'):
            statements = getattr(node, prop, None)
            if isinstance(statements, list):
                for current, following in zip(statements, statements[1:]):
                    if isinstance(current, (ast.Return, ast.Raise, ast.Continue, ast.Break)):
                        notes.append({'rule': 'unreachable_statement', 'line': following.lineno})
                        break
except (SyntaxError, tokenize.TokenError, ValueError, RecursionError):
    status = "parse_error"
print(json.dumps({'tokens': tokens, 'notes': notes[:24], 'status': status}))
