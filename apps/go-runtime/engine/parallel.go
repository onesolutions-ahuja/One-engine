package engine

import (
	"context"
	"log"
	"runtime/debug"
	"sync"
)

// pageWorkers: how much of one page is worked out at the same time. Low
// enough that one page never takes every database connection.
const pageWorkers = 6

// inParallel runs work(0) … work(count-1), several at a time. Inside a
// transaction they run one by one: it is a single connection.
func inParallel(ctx context.Context, count int, work func(index int)) {
	workers := min(pageWorkers, count)
	if tx, ok := ctx.Value(txContextKey{}).(querier); ok && tx != nil {
		workers = 1
	}
	if workers <= 1 {
		for index := 0; index < count && ctx.Err() == nil; index++ {
			work(index)
		}
		return
	}
	next := make(chan int)
	var wait sync.WaitGroup
	for worker := 0; worker < workers; worker++ {
		wait.Add(1)
		go func() {
			defer wait.Done()
			for index := range next {
				guarded(work, index)
			}
		}()
	}
	for index := 0; index < count && ctx.Err() == nil; index++ {
		next <- index
	}
	close(next)
	wait.Wait()
}

// guarded: one broken part never stops the server.
func guarded(work func(index int), index int) {
	defer func() {
		if problem := recover(); problem != nil {
			log.Printf("go-runtime: page part: %v\n%s", problem, debug.Stack())
		}
	}()
	work(index)
}

// aggregateAnswer is one total, or why there is none.
type aggregateAnswer struct {
	shared *sharedAggregate
	value  float64
	err    error
}

// runAggregates works out the totals, several at a time.
func (server *Server) runAggregates(ctx context.Context, session Session,
	wanted []*sharedAggregate, values map[string]Value) []aggregateAnswer {
	answers := make([]aggregateAnswer, len(wanted))
	for index, shared := range wanted {
		answers[index] = aggregateAnswer{shared: shared,
			err: &Error{Code: CodeUnavailable, Message: "Total not worked out"}}
	}
	inParallel(ctx, len(wanted), func(index int) {
		value, err := server.runAggregate(ctx, session, wanted[index], values)
		answers[index].value, answers[index].err = value, err
	})
	return answers
}
