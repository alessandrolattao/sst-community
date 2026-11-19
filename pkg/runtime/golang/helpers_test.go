package golang

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/sst/sst/v3/pkg/runtime"
)

func mustMkdirAll(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func mustWriteFile(t *testing.T, path string, contents string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(contents), 0o644); err != nil {
		t.Fatal(err)
	}
}

// requireGoToolchain skips when `go test -short` is set or when the
// `go` binary is not in PATH.
func requireGoToolchain(t *testing.T) {
	t.Helper()
	if testing.Short() {
		t.Skip("integration test; skipped under -short")
	}
	if _, err := exec.LookPath("go"); err != nil {
		t.Skipf("go toolchain not available: %v", err)
	}
}

// buildBootstrap runs a deploy-mode Build (Dev false, the branch that carries
// the linker flags) and returns the artifact bytes. Each call uses its own
// functionID, so the output path is fresh every time, the way a deploy's is.
func buildBootstrap(t *testing.T, cfgDir, handler, functionID string) []byte {
	t.Helper()

	input := &runtime.BuildInput{
		CfgPath:    filepath.Join(cfgDir, "sst.config.ts"),
		FunctionID: functionID,
		Handler:    handler,
	}
	if err := os.MkdirAll(input.Out(), 0o755); err != nil {
		t.Fatalf("mkdir out: %v", err)
	}

	out, err := New().Build(context.Background(), input)
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if len(out.Errors) > 0 {
		t.Fatalf("Build reported errors: %v", out.Errors)
	}

	bin, err := os.ReadFile(filepath.Join(input.Out(), "bootstrap"))
	if err != nil {
		t.Fatalf("read bootstrap: %v", err)
	}
	return bin
}
