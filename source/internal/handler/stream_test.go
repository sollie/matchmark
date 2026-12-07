package handler

import (
	"testing"
	"time"
)

func TestDefaultStreamLimitsHeartbeat(t *testing.T) {
	if got := defaultStreamLimits().heartbeat; got != 15*time.Second {
		t.Fatalf("default heartbeat = %v, want 15s", got)
	}
}
