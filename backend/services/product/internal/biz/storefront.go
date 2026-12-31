package biz

import (
	"context"
	"errors"
	"github.com/google/uuid"
)

// ErrCatalogUnavailable means no storefront revision has been published.
var ErrCatalogUnavailable = errors.New("catalog not published")

// ErrCatalogChanged signals that the caller must refresh its pinned revision.
var ErrCatalogChanged = errors.New("catalog revision changed")

// ErrListingNotFound means the listing is absent from the requested revision.
var ErrListingNotFound = errors.New("listing not found")

// StorefrontCategory pairs a public category code with its display name.
type StorefrontCategory struct{ Code, Name string }

// StorefrontProduct represents one listing with integral points rather than a cash price.
type StorefrontProduct struct {
	ID                                                        uuid.UUID
	Category, GameCode, Name, Description, Rarity, Kind, Icon string
	Points                                                    int64
	DisplayOnly                                               bool
	SourceVersion                                             int32
}

// StorefrontFilter selects and pages listings within one catalog revision.
type StorefrontFilter struct {
	Group, Category, Query, Sort string
	Offset, Limit                int32
}

// StorefrontReader resolves the active revision and reads listings scoped to that revision.
type StorefrontReader interface {
	Current(context.Context) (uuid.UUID, error)
	Categories(context.Context, uuid.UUID) ([]StorefrontCategory, error)
	List(context.Context, uuid.UUID, StorefrontFilter) ([]StorefrontProduct, int32, error)
	Get(context.Context, uuid.UUID, uuid.UUID) (StorefrontProduct, error)
}
