package main

import (
	"context"
	"crypto/tls"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/caddyserver/certmagic"

	"github.com/sollie/matchmark/internal/db"
	"github.com/sollie/matchmark/internal/handler"
	"github.com/sollie/matchmark/internal/repository"
	"github.com/sollie/matchmark/internal/service"
	"github.com/sollie/matchmark/internal/wa1500"
	"github.com/sollie/matchmark/web"
)

func main() {
	if isVersionRequest(os.Args[1:]) {
		printVersion(os.Stdout)
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "restore" {
		if err := runRestore(os.Args[2:], os.Getenv, os.Stdin, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "restore:", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "reset-password" {
		if err := runResetPassword(os.Args[2:], os.Getenv, os.Stdin, os.Stdout); err != nil {
			fmt.Fprintln(os.Stderr, "reset-password:", err)
			os.Exit(1)
		}
		return
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)
	logger.Info("starting matchmark", "version", version, "commit", commit, "built", date)
	if err := run(logger); err != nil {
		logger.Error("matchmark exited", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	cfg, err := LoadConfig(os.Getenv)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(cfg.DBPath), 0o750); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	conn, svcOpts, err := openDatabase(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()
	repo := repository.New(conn)
	eventLog, closer, err := openEventLog(cfg.LogFile, os.Stdout)
	if err != nil {
		return err
	}
	defer func() { _ = closer.Close() }()
	logTarget := cfg.LogFile
	if logTarget == "" {
		logTarget = "stdout"
	}
	logger.Info("event log started", "target", logTarget)
	audit := service.NewAudit(repo, eventLog)
	auth := service.NewAuth(repo, service.WithAuthAudit(audit))
	if err := auth.SeedAdmin(cfg.AdminUsername, cfg.AdminPassword); err != nil {
		return err
	}
	register := wa1500.NewClient()
	svcOpts = append(svcOpts, service.WithScoreLog(eventLog), service.WithAudit(audit), service.WithShooterRegister(register))
	svc := service.New(repo, svcOpts...)
	go svc.RunScreenSweep(ctx)
	go svc.RunShooterSync(ctx)
	api := handler.NewRouter(svc, repo,
		handler.WithAuth(auth, cfg.BaseURL),
		handler.WithVersion(version),
		handler.WithTLS(cfg.TLSMode != TLSPlain),
		handler.WithAudit(audit),
		handler.WithBackupDir(filepath.Dir(cfg.DBPath)),
		handler.WithWA1500(service.NewWA1500Lookup(register)),
	)
	root := trustedProxyRealIP(cfg.TrustedProxy)(requestLogger(logger)(securityHeaders(compression(!cfg.DisableCompression)(spaHandler(web.Dist(), api)))))
	baseCtx, cancelRequests := context.WithCancel(context.Background())
	defer cancelRequests()
	srv := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           root,
		BaseContext:       func(net.Listener) context.Context { return baseCtx },
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}

	errc := make(chan error, 1)
	go func() { errc <- serve(ctx, srv, cfg) }()

	select {
	case err := <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		logger.Info("shutting down, closing open streams")
		cancelRequests()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
}

func openDatabase(ctx context.Context, cfg Config) (*sql.DB, []service.Option, error) {
	if cfg.ReplicationURL == "" {
		conn, err := db.Open(cfg.DBPath)
		if err != nil {
			return nil, nil, err
		}
		slog.Info("database started", "path", cfg.DBPath, "replicated", false)
		return conn, nil, nil
	}
	conn, syncDB, err := db.OpenReplicated(ctx, cfg.DBPath, cfg.ReplicationURL)
	if err != nil {
		return nil, nil, err
	}
	slog.Info("database started", "path", cfg.DBPath, "replicated", true)
	replicator := service.NewReplicator(syncDB, cfg.ReplicationInterval, logf)
	go replicator.Run(ctx)
	slog.Info("replication started", "url", cfg.ReplicationURL, "interval", cfg.ReplicationInterval.String())
	return conn, []service.Option{service.WithReplicator(replicator)}, nil
}

func serve(ctx context.Context, srv *http.Server, cfg Config) error {
	switch cfg.TLSMode {
	case TLSStatic:
		cert, err := tls.LoadX509KeyPair(cfg.TLSCertFile, cfg.TLSKeyFile)
		if err != nil {
			return err
		}
		srv.TLSConfig = &tls.Config{
			Certificates: []tls.Certificate{cert},
			MinVersion:   tls.VersionTLS12,
		}
		ln, err := net.Listen("tcp", srv.Addr)
		if err != nil {
			return err
		}
		slog.Info("http server started", "addr", ln.Addr().String(), "tls", "static")
		return srv.ServeTLS(ln, "", "")
	case TLSACME:
		certmagic.Default.Logger = certmagicLogger()
		certmagic.DefaultACME.Agreed = true
		certmagic.DefaultACME.Email = cfg.ACMEEmail
		certmagic.DefaultACME.AltHTTPPort = 8080
		certmagic.DefaultACME.DisableTLSALPNChallenge = true
		certmagic.Default.Storage = &certmagic.FileStorage{Path: filepath.Join(filepath.Dir(cfg.DBPath), "certs")}
		magic := certmagic.NewDefault()
		if err := magic.ManageSync(ctx, []string{cfg.ACMEDomain}); err != nil {
			return fmt.Errorf("acme: %w", err)
		}
		srv.TLSConfig = magic.TLSConfig()
		srv.TLSConfig.MinVersion = tls.VersionTLS12
		ln, err := net.Listen("tcp", srv.Addr)
		if err != nil {
			return err
		}
		slog.Info("http server started", "addr", ln.Addr().String(), "tls", "acme", "domain", cfg.ACMEDomain)
		return srv.ServeTLS(ln, "", "")
	}
	ln, err := net.Listen("tcp", srv.Addr)
	if err != nil {
		return err
	}
	slog.Info("http server started", "addr", ln.Addr().String(), "tls", "none")
	return srv.Serve(ln)
}
