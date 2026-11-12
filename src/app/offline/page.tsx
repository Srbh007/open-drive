export default function OfflinePage() {
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center bg-background text-foreground">
      <h1 className="text-2xl font-bold">You are offline</h1>
      <p className="mt-2 text-muted-foreground">Please check your internet connection.</p>
    </div>
  );
}
