import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import static java.nio.charset.StandardCharsets.UTF_8;

public class Runner {
    static final ExecutorService workers = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(4));
    static final Map<String,FutureTask<Void>> jobs = new ConcurrentHashMap<>();
    static final String image = "node:24-alpine";
    static void reply(String id, String status, byte[] bytes) {
        System.out.println(id + " " + status + " " + Base64.getEncoder().encodeToString(bytes));
    }
    static void execute(String id, String encoded) {
        String name = "codesync-" + id;
        Process process = null;
        var timer = Executors.newSingleThreadScheduledExecutor();
        long started = System.nanoTime();
        try {
            process = new ProcessBuilder("docker","run","--pull=never","--rm","-i","--name",name,
                "--network=none","--read-only","--user=1000:1000","--cap-drop=ALL",
                "--security-opt=no-new-privileges","--memory=128m","--memory-swap=128m",
                "--cpus=0.5","--pids-limit=24","--ulimit","nofile=64:64","--log-driver=none",
                image,"timeout","-s","KILL","5","node","--max-old-space-size=64",
                "--input-type=module-typescript","-").redirectErrorStream(true).start();
            Process child = process;
            Thread worker = Thread.currentThread();
            timer.scheduleAtFixedRate(() -> {
                if (worker.isInterrupted()) child.destroyForcibly();
            }, 100,100,TimeUnit.MILLISECONDS);
            timer.schedule(child::destroyForcibly,10,TimeUnit.SECONDS);
            try (var input = process.getOutputStream()) {
                input.write(Base64.getDecoder().decode(encoded));
            }
            byte[] output = process.getInputStream().readNBytes(32769);
            if (output.length > 32768) {
                reply(id,"Output_limit",Arrays.copyOf(output,32768));
            } else {
                int exit = process.waitFor();
                reply(id, exit==0 ? "Finished" : exit==137 || (exit!=0 && System.nanoTime()-started>=5_000_000_000L) ? "Time_or_memory_limit" : "Exit_"+exit,output);
            }
        } catch (Exception error) {
            reply(id,"Stopped_or_unavailable",new byte[0]);
        } finally {
            timer.shutdownNow();
            if (process != null && process.isAlive()) process.destroyForcibly();
            Thread.interrupted();
            try {
                Process cleanup = new ProcessBuilder("docker","rm","-f",name)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD).start();
                if (!cleanup.waitFor(4,TimeUnit.SECONDS)) cleanup.destroyForcibly();
            } catch (Exception ignored) {}
            jobs.remove(id);
        }
    }
    public static void main(String[] args) throws IOException {
        try (var reader = new BufferedReader(new InputStreamReader(System.in,UTF_8))) {
            for (String line; (line=reader.readLine())!=null;) {
                final String[] parts=line.split(" ",2);
                String id=parts[0];
                if (!id.matches("[a-f0-9-]{36}")) continue;
                if (parts.length==1) {
                    var job=jobs.remove(id);
                    if (job!=null) job.cancel(true);
                    continue;
                }
                var job=new FutureTask<Void>(() -> { execute(id,parts[1]); return null; });
                jobs.put(id,job);
                try { workers.execute(job); }
                catch (RejectedExecutionException busy) {
                    jobs.remove(id);
                    reply(id,"Queue_full",new byte[0]);
                }
            }
        } finally { workers.shutdownNow(); }
    }
}
