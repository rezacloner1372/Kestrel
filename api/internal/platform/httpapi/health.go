// Package httpapi holds the HTTP router and shared handlers.
package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

// Pinger is anything that can check database connectivity.
type Pinger interface {
	Ping(ctx context.Context) error
}

type healthResponse struct {
	Status string `json:"status"`
	DB     string `json:"db"`
}

// Health reports API liveness and database reachability.
// 200 when the database answers, 503 otherwise.
func Health(db Pinger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()

		resp := healthResponse{Status: "ok", DB: "ok"}
		code := http.StatusOK
		if err := db.Ping(ctx); err != nil {
			resp = healthResponse{Status: "degraded", DB: "unreachable"}
			code = http.StatusServiceUnavailable
		}
		writeJSON(w, code, resp)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
