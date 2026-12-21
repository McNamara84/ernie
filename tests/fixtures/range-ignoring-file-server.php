<?php

declare(strict_types=1);

// A file host for real cURL tests of ranged GETs. It rejects HEAD, and only
// /honors-range/ answers a GET with the requested first bytes. Every other GET
// receives the complete 8 MiB file: plain with or without Content-Length, or
// zeros that gzip encodes into a few kilobytes.
$server = stream_socket_server('tcp://127.0.0.1:0', $errorCode, $errorMessage);

if ($server === false) {
    fwrite(STDERR, $errorMessage.PHP_EOL);

    exit(1);
}

fwrite(STDOUT, 'http://'.stream_socket_get_name($server, false).PHP_EOL);

$size = 8 * 1024 * 1024;
$gzip = (string) gzencode(str_repeat("\0", $size), 9);

while (($client = @stream_socket_accept($server, -1)) !== false) {
    stream_set_timeout($client, 5);
    $head = '';

    while (! str_ends_with($head, "\r\n\r\n") && ($line = fgets($client)) !== false) {
        $head .= $line;
    }

    [$method, $path] = explode(' ', $head, 3) + ['', ''];
    $route = explode('/', $path)[1] ?? '';
    $headers = ['Content-Type: text/csv', 'Connection: close'];
    $body = '';
    $streamed = 0;

    if ($method !== 'GET') {
        $status = '405 Method Not Allowed';
        $headers[] = 'Content-Length: 0';
    } elseif ($route === 'honors-range') {
        $status = '206 Partial Content';
        $body = str_repeat('x', 1024);
        $headers[] = 'Content-Range: bytes 0-1023/'.$size;
        $headers[] = 'Content-Length: 1024';
    } elseif ($route === 'gzip') {
        $status = '200 OK';
        $body = $gzip;
        $headers[] = 'Content-Encoding: gzip';
        $headers[] = 'Content-Length: '.strlen($gzip);
    } else {
        $status = '200 OK';
        $streamed = $size;

        if ($route === 'announced') {
            $headers[] = 'Content-Length: '.$size;
        }
    }

    $written = @fwrite($client, 'HTTP/1.1 '.$status."\r\n".implode("\r\n", $headers)."\r\n\r\n".$body);
    $chunk = str_repeat('x', 65536);

    // A client that aborts the transfer closes the socket, which ends the loop.
    for ($sent = 0; $written !== false && $sent < $streamed; $sent += strlen($chunk)) {
        $written = @fwrite($client, $chunk);
    }

    fclose($client);
}
