<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

final class ConfirmEmailChange extends Notification
{
    public function __construct(public readonly string $url) {}

    /** @return list<string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $message = (new MailMessage)->subject('Confirm your ERNIE email address')
            ->line('Review your requested email change within one hour.')
            ->action('Review email change', $this->url);

        // The configured failover ends in the log mailer, which discards live mail.
        if (app()->environment('production', 'staging') && in_array(config('mail.default'), ['failover', 'log', 'array'], true)) {
            $message->mailer('smtp');
        }

        return $message;
    }
}
