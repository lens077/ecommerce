// Classify only ordinary line-comment replacements inside Go function bodies.
// No module dependencies; invoked by verify-delivery-route.py in offline mode.
package main

import (
	"bytes"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"regexp"
	"strings"
)

var unsafe = regexp.MustCompile("(?i)(^\\s*(//|/\\*)\\s*(go:|line\\b|export\\b|extern\\b|nolint\\b|lint:|revive:|noinspection\\b|region\\b|endregion\\b|language=|swagger\\b|@|#)|@|go:|line:|nolint|lint:|revive:|code generated|DO NOT EDIT|#cgo)")

func scrub(src []byte) ([]byte, error) {
	set := token.NewFileSet()
	file, err := parser.ParseFile(set, "candidate.go", src, parser.ParseComments|parser.AllErrors)
	if err != nil {
		return nil, err
	}
	// Generated files and cgo sources never qualify.
	if ast.IsGenerated(file) {
		return nil, fmt.Errorf("generated source")
	}
	for _, i := range file.Imports {
		if i.Path.Value == "\"C\"" {
			return nil, fmt.Errorf("cgo source")
		}
	}
	var bodies []*ast.BlockStmt
	ast.Inspect(file, func(n ast.Node) bool {
		switch t := n.(type) {
		case *ast.FuncDecl:
			if t.Body != nil {
				bodies = append(bodies, t.Body)
			}
		case *ast.FuncLit:
			if t.Body != nil {
				bodies = append(bodies, t.Body)
			}
		}
		return true
	})
	var out bytes.Buffer
	last := 0
	for _, group := range file.Comments {
		for _, c := range group.List {
			// Leave package docs, directives, block comments, generated annotations, etc.
			// byte-for-byte intact. Only true ordinary one-line comments in function
			// bodies are eligible. Absolute source bytes outside the comment are kept.
			if !strings.HasPrefix(c.Text, "// ") || unsafe.MatchString(c.Text) {
				continue
			}
			internal := false
			for _, b := range bodies {
				if b.Lbrace < c.Pos() && c.End() < b.Rbrace {
					internal = true
					break
				}
			}
			if !internal {
				continue
			}
			start, end := set.PositionFor(c.Pos(), false).Offset, set.PositionFor(c.End(), false).Offset
			// Preserve the delimiters and preceding bytes. Never compare only AST shape.
			if start < last || end > len(src) {
				return nil, fmt.Errorf("bad source offsets")
			}
			out.Write(src[last:start])
			out.WriteString("// <ordinary comment>")
			last = end
		}
	}
	out.Write(src[last:])
	return out.Bytes(), nil
}
func main() {
	if len(os.Args) != 4 || os.Args[1] != "--" {
		os.Exit(2)
	}
	read := func(path string) []byte {
		b, e := os.ReadFile(path)
		if e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(2)
		}
		return b
	}
	a, err := scrub(read(os.Args[2]))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	b, err := scrub(read(os.Args[3]))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	if !bytes.Equal(a, b) {
		os.Exit(1)
	}
}
