package measure

import (
	"net/http/httptest"
	"sync"
	"testing"
)

// TestDown_ConcurrentBufferRace fires two parallel Down requests to verify
// (before the fix) and then guard against (after the fix) a data race on the
// shared download buffer.
func TestDown_ConcurrentBufferRace(t *testing.T) {
	h := Down(DownConfig{MaxBytes: 1 << 20})

	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest("GET", "/__down?bytes=131072", nil)
			h.ServeHTTP(rec, req)
			if rec.Code != 200 {
				t.Errorf("concurrent Down: status=%d", rec.Code)
			}
		}()
	}
	wg.Wait()
}
