package httpapi

import "net/http"

// Deps are the dependencies the router needs. Modules add fields here as
// they arrive; handlers never reach for globals.
type Deps struct {
	DB Pinger
}

// NewRouter builds the API routes.
func NewRouter(d Deps) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("GET /healthz", Health(d.DB))
	return mux
}
