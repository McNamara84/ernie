<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="no-referrer">
    <title>Confirm your email address · ERNIE</title>
</head>
<body>
    <main>
        <h1>Confirm your ERNIE sign-in address</h1>
        <p>Your new sign-in address will be {{ $user->pending_email }}.</p>
        <form method="post" action="{{ route('profile.email.apply', ['user' => $user->id, 'token' => $token], absolute: false) }}">
            @csrf
            <button type="submit">Confirm email change</button>
        </form>
    </main>
</body>
</html>
