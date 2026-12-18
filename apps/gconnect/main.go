// Command gconnect runs an installed engine for GridKit Web.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"workspace/apps"
	"workspace/packages/solver/engines"
	"workspace/packages/solver/server"
)

const usage = `Usage: gconnect [--site URL | --local] <engine> [installation]

  gconnect --version
  gconnect gridkit /opt/gridkit
  gconnect andes /path/to/andes-venv
  gconnect powerworld

The default prints a private solver URL to paste into GridKit Web. --site selects the relay origin.
--local serves on 127.0.0.1:8090 without a relay. Containers use --local=:8080.
PowerWorld uses registered SimAuto. Supply a path to verify the installation.
`

type options struct {
	engine, installation string
	site                 *url.URL
	local                string
}

func defaultSite() *url.URL {
	return &url.URL{Scheme: "https", Host: "app.gridkit.us"}
}

func parse(args []string) (options, error) {
	var opts options
	flags := flag.NewFlagSet("gconnect", flag.ContinueOnError)
	flags.Usage = func() { fmt.Fprint(flags.Output(), usage) }
	flags.Func("site", "GridKit Web origin", func(value string) error {
		var err error
		opts.site, err = originOf(value)
		return err
	})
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
	opts.engine, opts.installation = flags.Arg(0), flags.Arg(1)
	registered := opts.engine == "powerworld" && flags.NArg() == 1
	if !registered && (flags.NArg() != 2 || opts.installation == "") {
		return opts, errors.New(usage)
	}
	if opts.local != "" && opts.site != nil {
		return opts, errors.New("choose either --site or --local")
	}
	if opts.local == "" && opts.site == nil {
		opts.site = defaultSite()
	}
	return opts, nil
}

func main() {
	log.SetFlags(0)
	if len(os.Args) == 2 && os.Args[1] == "--version" {
		fmt.Println("gconnect", apps.Version())
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "health" {
		if err := health(); err != nil {
			log.Fatal(err)
		}
		return
	}
	opts, err := parse(os.Args[1:])
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err != nil {
		log.Fatal(err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, opts); err != nil && ctx.Err() == nil {
		log.Fatal(err)
	}
}

func run(ctx context.Context, opts options) (result error) {
	app, err := engines.Open(ctx, opts.engine, opts.installation)
	if err != nil {
		return fmt.Errorf("opening %s: %w", opts.engine, err)
	}
	handler, err := server.New(app)
	if err != nil {
		return err
	}
	defer func() { result = errors.Join(result, handler.Close()) }()
	if opts.local != "" {
		return serve(ctx, opts.local, handler)
	}
	for name, version := range app.Manifest().Engine {
		if strings.EqualFold(name, opts.engine) {
			fmt.Println(name, version)
			break
		}
	}
	return connect(ctx, opts.site, handler, os.Stdin, os.Stdout)
}
