export default function App() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <div className="text-center space-y-4">
        <h1 className="text-4xl font-bold text-foreground">OpenMigrate</h1>
        <p className="text-muted-foreground text-lg">
          Helpdesk migration platform — UI coming in Chunk 6
        </p>
        <div className="flex gap-3 justify-center text-sm text-muted-foreground">
          <a
            href="http://localhost:3001/health"
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-foreground transition-colors"
          >
            API health
          </a>
          <span>·</span>
          <a
            href="http://localhost:15672"
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-foreground transition-colors"
          >
            RabbitMQ
          </a>
          <span>·</span>
          <a
            href="http://localhost:9001"
            target="_blank"
            rel="noreferrer"
            className="underline hover:text-foreground transition-colors"
          >
            MinIO
          </a>
        </div>
      </div>
    </div>
  )
}
