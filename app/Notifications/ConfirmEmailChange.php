<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Notifications\Messages\MailMessage;

final class ConfirmEmailChange extends EmailChangeNotification
{
    public function __construct(public readonly string $url) {}

    public function toMail(object $notifiable): MailMessage
    {
        return $this->mailMessage()->subject('Confirm your ERNIE email address')
            ->line('Review your requested email change within one hour.')
            ->action('Review email change', $this->url);
    }
}
