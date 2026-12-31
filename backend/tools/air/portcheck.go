// Local development-only preflight. Reads only the listen address from the
// selected file and never logs other configuration data.
package main

import (
	"fmt"
	"net"
	"os"
	"strconv"

	"gopkg.in/yaml.v3"
)

func check(kind, value string) error {
	addr := value
	if kind == "file" || kind == "source" {
		body, err := os.ReadFile(value)
		if err != nil {
			return fmt.Errorf("cannot read development configuration")
		}
		var config struct {
			Server struct {
				Addr string `yaml:"addr"`
			} `yaml:"server"`
			ConfigCenter struct {
				Environment string `yaml:"environment"`
			} `yaml:"config_center"`
		}
		if yaml.Unmarshal(body, &config) != nil {
			return fmt.Errorf("invalid development configuration")
		}
		if kind == "source" {
			if config.ConfigCenter.Environment != "dev" {
				return fmt.Errorf("only Config Center dev selectors may be used with Air")
			}
			return nil
		}
		addr = config.Server.Addr
	} else if kind != "addr" {
		return fmt.Errorf("unknown preflight mode")
	}
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("server.addr must contain an explicit TCP port")
	}
	n, err := strconv.Atoi(port)
	if err != nil || n <= 0 || n > 65535 {
		return fmt.Errorf("invalid development TCP port")
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("development address cannot be bound (check for port conflict): %w", err)
	}
	return listener.Close()
}
func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: portcheck file|source|addr VALUE")
		os.Exit(2)
	}
	if err := check(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, "air:", err)
		os.Exit(1)
	}
}
