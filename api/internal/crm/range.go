package crm

import (
	"net/http"
	"time"
)

// Optional day bounds are inclusive for the operator and half-open in SQL.
func reportBounds(w http.ResponseWriter, r *http.Request) (*time.Time, *time.Time, bool) {
	var start, end *time.Time
	for i, key := range []string{"from", "to"} {
		v := r.URL.Query().Get(key)
		if v == "" {
			continue
		}
		day, err := time.ParseInLocation(time.DateOnly, v, tehran)
		if err != nil {
			fail(w, 400, "تاریخ معتبر انتخاب کنید")
			return nil, nil, false
		}
		if i == 0 {
			start = &day
		} else {
			day = day.AddDate(0, 0, 1)
			end = &day
		}
	}
	if start != nil && end != nil && !start.Before(*end) {
		fail(w, 400, "بازهٔ تاریخ نامعتبر است")
		return nil, nil, false
	}
	return start, end, true
}
