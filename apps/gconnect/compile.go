package main

import (
	"flag"
	"fmt"
	"github.com/lukelowry/gridkit-web/packages/formats/compiler"
	"github.com/lukelowry/gridkit-web/packages/library"
	"os"
)

func compile(args []string) error {
	flags := flag.NewFlagSet("compile", flag.ContinueOnError)
	output := flags.String("o", "", "output directory")
	flags.Usage = func() { fmt.Print(usage) }
	if err := flags.Parse(args); err != nil {
		if err == flag.ErrHelp {
			return nil
		}
		return err
	}
	if flags.NArg() == 0 {
		return fmt.Errorf("supply a case or library directory")
	}
	if info, err := os.Stat(flags.Arg(0)); err == nil && info.IsDir() {
		if flags.NArg() != 1 {
			return fmt.Errorf("choose one library directory")
		}
		return library.Compile(flags.Arg(0), *output)
	}
	return compiler.CompileFiles(flags.Args(), *output)
}
