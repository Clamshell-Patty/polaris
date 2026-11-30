Set-Location -LiteralPath $PSScriptRoot
& '.\llama-cpu\llama-server.exe' -m '.\nomic-embed-text-v2-moe.Q4_K_M.gguf' --embedding --host 127.0.0.1 --port 18081 --alias nomic-embed-text-v2-moe -ngl 0 -t 4 -c 2048 -b 2048 -ub 2048 2>&1 | Tee-Object -FilePath '.\embedding.log'
