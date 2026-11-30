<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

abstract class EmailChangeNotification extends Notification
{
    /** @return list<string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    protected function mailMessage(): MailMessage
    {
        $message = new MailMessage;

        // In live environments the configured failover ends in a discarding log mailer.
        if (app()->environment('production', 'staging') && in_array(config('mail.default'), ['failover', 'log', 'array'], true)) {
            $message->mailer('smtp');
        }

        return $message;
    }
}
