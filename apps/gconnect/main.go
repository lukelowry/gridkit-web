// Command gconnect compiles inputs and serves an installed GridKit locally.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/lukelowry/gridkit-web/apps"
	"github.com/lukelowry/gridkit-web/packages/solver/gridkit"
)

const usage = `gconnect --local[=host:port] [path]
gconnect compile [-o directory] <name>.case.json [inputs ...]
gconnect compile -o directory library
gconnect --version
`

type options struct {
	installation string
	local        string
}

func parse(args []string) (options, error) {
	var opts options
	flags := flag.NewFlagSet("gconnect", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.BoolFunc("local", "serve locally", func(value string) error {
		if value == "true" {
			value = "127.0.0.1:8090"
		}
		if _, port, err := net.SplitHostPort(value); err != nil || port == "" {
			return errors.New("expected --local or --local=host:port")
		}
		opts.local = value
		return nil
	})
	if err := flags.Parse(args); err != nil {
		return opts, err
	}
	opts.installation = flags.Arg(0)
	if flags.NArg() > 1 || (flags.NArg() == 1 && opts.installation == "") {
		return opts, errors.New(strings.TrimSpace(usage))
	}
	if opts.local == "" {
		return opts, errors.New(strings.TrimSpace(usage))
	}
	return opts, nil
}

func main() {
	args := os.Args[1:]
	if len(args) == 1 && args[0] == "--version" {
		fmt.Println("gconnect", apps.Version())
		return
	}
	if err := launch(args); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func launch(args []string) error {
	if len(args) > 0 && args[0] == "compile" {
		return compile(args[1:])
	}
	if len(args) == 1 && args[0] == "health" {
		return health()
	}
	opts, err := parse(args)
	if errors.Is(err, flag.ErrHelp) {
		fmt.Print(usage)
		return nil
	}
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	err = run(ctx, opts)
	if ctx.Err() != nil {
		return nil
	}
	return err
}

func run(ctx context.Context, opts options) (result error) {
	handler, err := gridkit.Open(opts.installation)
	if err != nil {
		return err
	}
	defer func() { result = errors.Join(result, handler.Close()) }()
	return serve(ctx, opts.local, handler)
}
