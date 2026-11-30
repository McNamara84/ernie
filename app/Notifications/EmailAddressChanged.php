<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;

final class EmailAddressChanged extends EmailChangeNotification implements ShouldQueue
{
    use Queueable;

    public function toMail(object $notifiable): MailMessage
    {
        return $this->mailMessage()->subject('Your ERNIE sign-in address changed')
            ->line('Your ERNIE sign-in email has been changed. If you did not request this, contact your administrator.');
    }
}
