package repository

import "context"

type ClubSettings struct {
	Name       string
	Palette    string
	HasLogo    bool
	LogoWidth  int
	LogoHeight int
	Version    int64

	UnclassifiedClass string
	DefaultRangeID    *int64
}

type ClubLogo struct {
	Data        []byte
	ContentType string
	Width       int
	Height      int
}

func (r *Repository) GetClub(ctx context.Context) (ClubSettings, error) {
	var c ClubSettings
	err := r.db.QueryRowContext(ctx,
		`SELECT name, palette, logo IS NOT NULL, logo_width, logo_height, version, unclassified_class, default_range_id FROM club_settings WHERE id = 1`).Scan(&c.Name, &c.Palette, &c.HasLogo, &c.LogoWidth, &c.LogoHeight, &c.Version, &c.UnclassifiedClass, &c.DefaultRangeID)
	return c, mapErr(err)
}

func (r *Repository) SetClubName(ctx context.Context, name string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET name = ?, version = version + 1 WHERE id = 1`, name)
	return err
}

func (r *Repository) SetClubPalette(ctx context.Context, palette string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET palette = ?, version = version + 1 WHERE id = 1`, palette)
	return err
}

func (r *Repository) SetClubUnclassifiedClass(ctx context.Context, class string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET unclassified_class = ?, version = version + 1 WHERE id = 1`, class)
	return err
}

func (r *Repository) GetClubLogo(ctx context.Context) (ClubLogo, error) {
	var l ClubLogo
	err := r.db.QueryRowContext(ctx,
		`SELECT logo, logo_content_type FROM club_settings WHERE id = 1 AND logo IS NOT NULL`).Scan(&l.Data, &l.ContentType)
	return l, mapErr(err)
}

func (r *Repository) SetClubLogo(ctx context.Context, logo ClubLogo) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET logo = ?, logo_content_type = ?, logo_width = ?, logo_height = ?, version = version + 1 WHERE id = 1`,
		logo.Data, logo.ContentType, logo.Width, logo.Height)
	return err
}

func (r *Repository) SetClubLogoDimensions(ctx context.Context, width, height int) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET logo_width = ?, logo_height = ? WHERE id = 1`,
		width, height)
	return err
}

func (r *Repository) DeleteClubLogo(ctx context.Context) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE club_settings SET logo = NULL, logo_content_type = '', logo_width = 0, logo_height = 0, version = version + 1 WHERE id = 1`)
	return err
}
